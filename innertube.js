// Minimal InnerTube client (YouTube's internal API used by youtube.com itself).
// Runs in Electron's main process so requests aren't subject to browser CORS.
// No API key or Google Cloud project needed.

const { net } = require('electron');

const BASE = 'https://www.youtube.com/youtubei/v1';
const FALLBACK_CLIENT_VERSION = '2.20251030.01.00';
const VIDEOS_ONLY_FILTER = 'EgIQAQ=='; // search "params" value for Type: Video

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

function parseSearch(data) {
  const videos = [];
  const seen = new Set();
  let continuation = null;

  walk(data, (node) => {
    if (node.videoRenderer?.videoId) {
      const id = node.videoRenderer.videoId;
      if (!seen.has(id)) {
        seen.add(id);
        videos.push(parseVideoRenderer(node.videoRenderer));
      }
      return false; // don't descend into the video itself
    }
    const token = node.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
    if (token) continuation = token;
  });

  return { videos, continuation };
}

// --- public API -------------------------------------------------------------

async function search(query) {
  const data = await post('search', { query, params: VIDEOS_ONLY_FILTER });
  return parseSearch(data);
}

async function searchMore(continuation) {
  const data = await post('search', { continuation });
  return parseSearch(data);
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

module.exports = { search, searchMore, videoDetails };
