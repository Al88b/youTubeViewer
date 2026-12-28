// Minimal InnerTube client (YouTube's internal API used by youtube.com itself).
// Runs in Electron's main process so requests aren't subject to browser CORS.
// No API key or Google Cloud project needed.

const { net } = require('electron');

const BASE = 'https://www.youtube.com/youtubei/v1';
const FALLBACK_CLIENT_VERSION = '2.20251030.01.00';
// Search "params" values for the Type filter.
const SEARCH_FILTERS = { video: 'EgIQAQ==', playlist: 'EgIQAw==' };

let clientVersion = null;
let visitorData = null;

// Pull the live client version + visitor id from the YouTube homepage config,
// falling back to a hard-coded version if that fails.
async function init() {
  if (clientVersion) return;
  try {
    const res = await net.fetch('https://www.youtube.com/?hl=en', {
      headers: { 'Accept-Language': 'en-US,en;q=0.9' }
    });
    const html = await res.text();
    clientVersion = html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/)?.[1] || null;
    visitorData = html.match(/"VISITOR_DATA":"([^"]+)"/)?.[1] || null;
  } catch (err) {
    console.warn('InnerTube init failed, using fallback client version:', err.message);
  }
  clientVersion = clientVersion || FALLBACK_CLIENT_VERSION;
}

async function post(endpoint, body) {
  await init();
  const context = {
    client: {
      clientName: 'WEB',
      clientVersion,
      hl: 'en',
      gl: 'GB',
      ...(visitorData ? { visitorData } : {})
    }
  };

  const res = await net.fetch(`${BASE}/${endpoint}?prettyPrint=false`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-YouTube-Client-Name': '1',
      'X-YouTube-Client-Version': clientVersion,
      'Origin': 'https://www.youtube.com',
      ...(visitorData ? { 'X-Goog-Visitor-Id': visitorData } : {})
    },
    body: JSON.stringify({ context, ...body })
  });

  if (!res.ok) throw new Error(`InnerTube ${endpoint} failed: HTTP ${res.status}`);
  return res.json();
}

// --- response parsing -------------------------------------------------------
// InnerTube responses are deeply nested and their layout shifts over time, so
// instead of hard-coding paths we walk the tree and pick out what we need.

function walk(node, visit) {
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit);
  } else if (node && typeof node === 'object') {
    if (visit(node) === false) return;
    for (const key in node) walk(node[key], visit);
  }
}

const text = (t) => t?.simpleText ?? t?.runs?.map((r) => r.text).join('') ?? '';

function parseVideoRenderer(v) {
  const thumbs = v.thumbnail?.thumbnails || [];
  return {
    id: v.videoId,
    title: text(v.title),
    channel: text(v.ownerText || v.longBylineText || v.shortBylineText),
    duration: text(v.lengthText),
    views: text(v.shortViewCountText || v.viewCountText),
    published: text(v.publishedTimeText),
    thumbnail: thumbs.length ? thumbs[thumbs.length - 1].url : `https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg`,
    live: !v.lengthText && !!v.badges?.some((b) => b.metadataBadgeRenderer?.style === 'BADGE_STYLE_TYPE_LIVE_NOW')
  };
}

// Rows on a playlist page (playlistVideoRenderer) and in a mix (playlistPanelVideoRenderer).
function parsePlaylistVideo(v) {
  const [views, , published] = v.videoInfo?.runs || []; // "1.2M views", " • ", "2 years ago"
  return {
    ...parseVideoRenderer(v),
    views: views?.text || '',
    published: published?.text || ''
  };
}

// YouTube is replacing the old *Renderer objects with "lockups", which describe both
// videos and playlists. Returns null for anything that is neither.
function parseLockup(l) {
  const isVideo = l.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO';
  const isPlaylist = /_(PLAYLIST|PODCAST|SHOW|COURSE)$/.test(l.contentType || '');
  if (!l.contentId || !(isVideo || isPlaylist)) return null;

  const meta = l.metadata?.lockupMetadataViewModel;
  const parts = (meta?.metadata?.contentMetadataViewModel?.metadataRows || [])
    .flatMap((row) => row.metadataParts || [])
    .map((part) => part.text)
    .filter((t) => t?.content);
  const isChannel = (t) => !!t.commandRuns?.[0]?.onTap?.innertubeCommand?.browseEndpoint;
  const find = (re) => parts.find((t) => re.test(t.content))?.content || '';

  const badges = [];
  walk(l.contentImage, (node) => {
    if (node.thumbnailBadgeViewModel?.text) badges.push(node.thumbnailBadgeViewModel.text);
  });

  const image = isVideo
    ? l.contentImage?.thumbnailViewModel?.image
    : l.contentImage?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel?.image;
  const common = {
    id: l.contentId,
    title: meta?.title?.content || '',
    channel: (parts.find(isChannel) || parts[0])?.content || '',
    thumbnail: image?.sources?.at(-1)?.url || ''
  };

  if (isPlaylist) {
    return { ...common, type: 'playlist', count: badges.find((b) => /\d/.test(b)) || '' };
  }
  return {
    ...common,
    thumbnail: common.thumbnail || `https://i.ytimg.com/vi/${l.contentId}/mqdefault.jpg`,
    duration: badges.find((b) => /^[\d:]+$/.test(b)) || '',
    views: find(/\b(views?|watching)$/i),
    published: find(/\bago$/i),
    live: badges.some((b) => /^live$/i.test(b))
  };
}

function parseSearch(data, type) {
  const items = [];
  const seen = new Set();
  let continuation = null;

  walk(data, (node) => {
    if (node.videoRenderer?.videoId) {
      const id = node.videoRenderer.videoId;
      if (!seen.has(id)) {
        seen.add(id);
        if (type === 'video') items.push(parseVideoRenderer(node.videoRenderer));
      }
      return false; // don't descend into the video itself
    }
    if (node.lockupViewModel) {
      const item = parseLockup(node.lockupViewModel);
      if (item && (item.type || 'video') === type && !seen.has(item.id)) {
        seen.add(item.id);
        items.push(item);
      }
      return false;
    }
    const token = node.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
    if (token) continuation = token;
  });

  return { items, continuation };
}

// Find the list of videos on a playlist page (or in a continuation of one).
// The "load more" token is only taken from that same list, because the page can hold
// others, e.g. for recommended playlists.
function parsePlaylistItems(data) {
  let list = null;
  const isVideo = (n) => n?.playlistVideoRenderer
    || n?.lockupViewModel?.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO';
  (function find(node) {
    if (list || !node || typeof node !== 'object') return;
    if (Array.isArray(node) && node.some(isVideo)) {
      list = node;
      return;
    }
    Object.values(node).forEach(find);
  })(data);

  const videos = [];
  let continuation = null;
  for (const node of list || []) {
    if (node.playlistVideoRenderer) {
      const v = node.playlistVideoRenderer;
      // Deleted and private videos stay in the list but can't be played.
      if (v.videoId && v.isPlayable !== false) videos.push(parsePlaylistVideo(v));
    } else if (isVideo(node)) {
      const video = parseLockup(node.lockupViewModel);
      if (video) videos.push(video);
    } else if (node.continuationItemRenderer || node.continuationItemViewModel) {
      walk(node, (n) => { continuation = n.continuationCommand?.token || continuation; });
    }
  }
  return { videos, continuation };
}

// --- public API -------------------------------------------------------------

// type is 'video' or 'playlist'.
async function search(query, type) {
  const data = await post('search', { query, params: SEARCH_FILTERS[type] });
  return parseSearch(data, type);
}

async function searchMore(continuation, type) {
  const data = await post('search', { continuation });
  return parseSearch(data, type);
}

// First page of a playlist (up to 100 videos). Returns { id, title, videos, continuation, error }.
async function playlist(id, videoId) {
  // Auto-generated mixes have no page of their own; they only exist alongside a video.
  if (/^RD(?!CLAK)/.test(id)) return mix(id, videoId);

  const data = await post('browse', { browseId: `VL${id}` });
  const { videos, continuation } = parsePlaylistItems(data);
  let error = null;
  if (!videos.length && !continuation) {
    walk(data.alerts, (node) => { error = error || text(node.alertRenderer?.text); });
    error = error || 'This playlist is empty or unavailable.';
  }
  return {
    id,
    title: data.metadata?.playlistMetadataRenderer?.title
      || data.header?.pageHeaderRenderer?.pageTitle
      || 'Playlist',
    videos,
    continuation,
    error
  };
}

async function mix(id, videoId) {
  const seed = videoId || id.match(/^RD(?:MM|AMVM)?([\w-]{11})$/)?.[1];
  const data = await post('next', { playlistId: id, ...(seed ? { videoId: seed } : {}) });
  let panel = null;
  walk(data, (node) => {
    // The panel sits directly under "playlist", without a renderer name.
    if (!panel && node.contents?.some?.((c) => c.playlistPanelVideoRenderer)) panel = node;
    return !panel;
  });
  const videos = (panel?.contents || [])
    .map((c) => c.playlistPanelVideoRenderer)
    .filter((v) => v?.videoId && !v.unplayableText)
    .map(parsePlaylistVideo);
  return {
    id,
    title: text(panel?.titleText) || (typeof panel?.title === 'string' ? panel.title : text(panel?.title)) || 'Mix',
    videos,
    continuation: null,
    error: videos.length ? null : 'This mix is unavailable.'
  };
}

async function playlistMore(continuation) {
  return parsePlaylistItems(await post('browse', { continuation }));
}

// Title, channel, views and description for the "now playing" panel.
async function videoDetails(videoId) {
  const data = await post('next', { videoId });
  let primary = null;
  let secondary = null;
  walk(data, (node) => {
    if (node.videoPrimaryInfoRenderer) primary = node.videoPrimaryInfoRenderer;
    if (node.videoSecondaryInfoRenderer) secondary = node.videoSecondaryInfoRenderer;
    return !(primary && secondary);
  });

  const description = secondary?.attributedDescription?.content ?? text(secondary?.description);
  return {
    id: videoId,
    title: text(primary?.title),
    views: text(primary?.viewCount?.videoViewCountRenderer?.viewCount),
    published: text(primary?.dateText),
    channel: text(secondary?.owner?.videoOwnerRenderer?.title),
    subscribers: text(secondary?.owner?.videoOwnerRenderer?.subscriberCountText),
    description
  };
}

module.exports = { search, searchMore, playlist, playlistMore, videoDetails };
