// UI logic. All YouTube data comes from window.youtube (see preload.js),
// which calls the InnerTube API from the main process. No API key required.

const searchInput = document.getElementById('search-input');
const searchBtn = document.getElementById('search-btn');
const resultsList = document.getElementById('results-list');
const searchType = document.getElementById('search-type');
const loadMoreBtn = document.getElementById('load-more');
const playerContainer = document.getElementById('player');
const info = document.getElementById('video-info');
const sidebar = document.getElementById('sidebar');
const resultsView = document.getElementById('results-view');
const playlistView = document.getElementById('playlist-view');
const playlistTitle = document.getElementById('playlist-title');
const playlistList = document.getElementById('playlist-list');
const playlistStatus = document.getElementById('playlist-status');
const backBtn = document.getElementById('back-btn');
const queueBar = document.getElementById('queue-bar');
const queueTitle = document.getElementById('queue-title');
const queuePosition = document.getElementById('queue-position');
const prevBtn = document.getElementById('prev-btn');
const nextBtn = document.getElementById('next-btn');

let continuation = null;
let loading = false;
let resultsType = 'video'; // what the current results were searched for

function el(tag, className, textContent) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (textContent) node.textContent = textContent; // textContent, never innerHTML: titles are untrusted
  return node;
}

function setStatus(message) {
  resultsList.replaceChildren(el('p', 'status', message));
}

// --- playback ---------------------------------------------------------------

const PLAYER_ORIGIN = 'https://www.youtube-nocookie.com';
let player = null; // { iframe, ready, state } for the current embed
let currentVideo = null;

// Pass reuse=true to load the video into the existing player, which keeps fullscreen
// going from one playlist entry to the next.
function playVideo(video, { reuse = false } = {}) {
  currentVideo = video;
  clearTimeout(skipTimer);

  if (reuse && player?.ready) {
    playerCommand('loadVideoById', [video.id]);
  } else {
    const iframe = document.createElement('iframe');
    iframe.src = `${PLAYER_ORIGIN}/embed/${video.id}?autoplay=1&rel=0&playsinline=1&enablejsapi=1&origin=${encodeURIComponent(location.origin)}`;
    iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    player = { iframe, ready: false, state: null };
    iframe.addEventListener('load', () => connectPlayer(iframe));
    playerContainer.replaceChildren(iframe);
  }

  updateActive();
  showDetails(video);
}

function playSingle(video) {
  openRequest++; // cancel any playlist that is still opening
  queue = null;
  playVideo(video);
  updateQueueBar();
}

function updateActive() {
  document.querySelectorAll('.search-item.active').forEach((n) => n.classList.remove('active'));
  if (queue) {
    if (queue.playlist === shownPlaylist) playlistList.children[queue.index]?.classList.add('active');
  } else if (currentVideo) {
    resultsList.querySelector(`.search-item[data-id="${currentVideo.id}"]`)?.classList.add('active');
  }
}

// --- player events ----------------------------------------------------------
// The embed reports its state through postMessage. This is the same protocol that
// YouTube's iframe_api script uses; talking to it directly means no remote script
// has to run in this page.

function postToPlayer(message) {
  player?.iframe.contentWindow?.postMessage(JSON.stringify({ id: 1, channel: 'widget', ...message }), PLAYER_ORIGIN);
}

function playerCommand(func, args) {
  postToPlayer({ event: 'command', func, args });
}

// Say hello until the player answers: it may not be listening yet when the frame loads.
function connectPlayer(iframe, tries = 0) {
  if (player?.iframe !== iframe || player.ready || tries > 40) return;
  postToPlayer({ event: 'listening' });
  setTimeout(() => connectPlayer(iframe, tries + 1), 250);
}

window.addEventListener('message', (e) => {
  if (!player || e.origin !== PLAYER_ORIGIN || e.source !== player.iframe.contentWindow) return;
  let msg;
  try { msg = JSON.parse(e.data); } catch { return; }

  if (!player.ready) {
    player.ready = true;
    playerCommand('addEventListener', ['onStateChange']);
    playerCommand('addEventListener', ['onError']);
  }
  if (msg.event === 'onStateChange') {
    const ended = msg.info === 0 && player.state !== 0;
    player.state = msg.info;
    if (msg.info === 1) { // playing
      failures = 0;
      clearTimeout(skipTimer);
    }
    if (ended) step(1);
  } else if (msg.event === 'onError' && queue) {
    // Some videos can't be embedded. Leave the message up briefly, then move on,
    // but give up if nothing plays rather than racing through the whole list.
    clearTimeout(skipTimer);
    if (++failures < MAX_FAILURES) skipTimer = setTimeout(() => step(1), 2000);
  }
});

// --- playlists --------------------------------------------------------------

const MAX_FAILURES = 5;
let queue = null; // what's playing: { playlist, index }; null for a single video
let shownPlaylist = null; // what's in the sidebar, which can differ from the queue
let openRequest = 0;
let failures = 0;
let skipTimer = null;
let resultsScroll = 0;

// Accepts playlist links, watch/youtu.be links with a list, and bare playlist ids.
function parsePlaylistLink(input) {
  if (/^(PL|UU|OL|FL|RD)[\w-]{11,}$/.test(input)) return { id: input };
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    return null;
  }
  if (!/(^|\.)(youtube\.com|youtu\.be)$/.test(url.hostname)) return null;
  const id = url.searchParams.get('list');
  if (!id) return null;
  const videoId = url.searchParams.get('v') || (url.hostname.endsWith('youtu.be') ? url.pathname.slice(1) : '');
  return { id, videoId };
}

function showResults() {
  if (resultsView.hidden) {
    playlistView.hidden = true;
    resultsView.hidden = false;
    sidebar.scrollTop = resultsScroll;
  }
}

function showPlaylist(playlist) {
  if (!resultsView.hidden) resultsScroll = sidebar.scrollTop;
  resultsView.hidden = true;
  playlistView.hidden = false;
  shownPlaylist = playlist;
  playlistTitle.textContent = playlist.title;
  playlistList.replaceChildren();
  sidebar.scrollTop = 0;
  appendPlaylistRows(playlist);
  setPlaylistStatus('');
  updateActive();
  playlistList.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
}

function setPlaylistStatus(message) {
  playlistStatus.textContent = message;
  playlistStatus.hidden = !message;
}

function appendPlaylistRows(playlist) {
  for (let i = playlistList.children.length; i < playlist.videos.length; i++) {
    playlistList.append(renderItem(playlist.videos[i], () => {
      failures = 0;
      playFromPlaylist(playlist, i);
    }));
  }
}

async function openPlaylist({ id, videoId, title }) {
  const request = ++openRequest;
  showPlaylist({ id, title: title || 'Playlist', videos: [], continuation: null });
  setPlaylistStatus('Loading playlist…');

  try {
    const playlist = await window.youtube.playlist(id, videoId);
    if (request !== openRequest) return;
    if (playlist.error) {
      setPlaylistStatus(playlist.error);
      return;
    }
    // A watch link can point at a video beyond the first page.
    const find = () => playlist.videos.findIndex((v) => v.id === videoId);
    while (playlist.continuation && (!playlist.videos.length || (videoId && find() < 0))) {
      if (!await fetchMore(playlist)) break;
      if (request !== openRequest) return;
    }
    showPlaylist(playlist);
    if (!playlist.videos.length) {
      setPlaylistStatus('No playable videos in this playlist.');
      return;
    }
    failures = 0;
    playFromPlaylist(playlist, Math.max(0, find()));
    playlistList.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  } catch (err) {
    if (request !== openRequest) return;
    console.error('Could not load playlist:', err);
    setPlaylistStatus('Failed to load the playlist. Check your connection and try again.');
  }
}

// Fetch the next page. Scrolling and playback can both ask for it, so they share one
// request. Resolves to false if nothing could be loaded.
function fetchMore(playlist) {
  if (!playlist.continuation) return Promise.resolve(false);
  playlist.pending ??= (async () => {
    try {
      const page = await window.youtube.playlistMore(playlist.continuation);
      playlist.videos.push(...page.videos);
      playlist.continuation = page.continuation;
      if (shownPlaylist === playlist) appendPlaylistRows(playlist);
      updateQueueBar();
      return true;
    } catch (err) {
      console.error('Could not load more of the playlist:', err);
      return false;
    } finally {
      playlist.pending = null;
    }
  })();
  return playlist.pending;
}

function playFromPlaylist(playlist, index) {
  openRequest++;
  const reuse = queue?.playlist === playlist;
  queue = { playlist, index };
  playVideo(playlist.videos[index], { reuse });
  updateQueueBar();
}

// Move forwards or backwards through the playlist, loading more of it when needed.
async function step(delta) {
  if (!queue) return;
  const from = queue;
  const { playlist } = from;
  const index = from.index + delta;
  while (index >= playlist.videos.length && playlist.continuation) {
    if (!await fetchMore(playlist)) break;
  }
  if (queue !== from || !playlist.videos[index]) return; // something else was picked, or the end
  playFromPlaylist(playlist, index);
}

function updateQueueBar() {
  queueBar.hidden = !queue;
  if (!queue) return;
  const { playlist, index } = queue;
  queueTitle.textContent = playlist.title;
  queuePosition.textContent = `${index + 1} / ${playlist.videos.length}${playlist.continuation ? '+' : ''}`;
  prevBtn.disabled = index === 0;
  nextBtn.disabled = index + 1 >= playlist.videos.length && !playlist.continuation;
}

prevBtn.addEventListener('click', () => { failures = 0; step(-1); });
nextBtn.addEventListener('click', () => { failures = 0; step(1); });
queueTitle.addEventListener('click', () => { if (queue) showPlaylist(queue.playlist); });
backBtn.addEventListener('click', () => {
  openRequest++;
  showResults();
});

// --- details ----------------------------------------------------------------

async function showDetails(video) {
  // Show what we already know straight away, then fill in the rest.
  info.hidden = false;
  info.querySelector('.title').textContent = video.title;
  info.querySelector('.meta').textContent = [video.channel, video.views].filter(Boolean).join(' • ');
  info.querySelector('.description').textContent = '';
  info.querySelector('.watch-link').href = `https://www.youtube.com/watch?v=${video.id}`;

  try {
    const d = await window.youtube.videoDetails(video.id);
    if (!d.title || currentVideo !== video) return; // another video has started since
    info.querySelector('.title').textContent = d.title;
    info.querySelector('.meta').textContent = [d.channel, d.subscribers, d.views, d.published]
      .filter(Boolean).join(' • ');
    info.querySelector('.description').textContent = d.description || '';
  } catch (err) {
    console.warn('Could not load video details:', err);
  }
}

// --- search -----------------------------------------------------------------

function renderResult(item) {
  return renderItem(item, () => (item.type === 'playlist' ? openPlaylist(item) : playSingle(item)));
}

function renderItem(video, onActivate) {
  const item = el('div', 'search-item');
  item.dataset.id = video.id;
  item.tabIndex = 0;

  const thumb = el('div', 'thumb');
  const img = el('img');
  img.src = video.thumbnail;
  img.alt = '';
  img.loading = 'lazy';
  thumb.append(img);
  const badge = video.count || video.duration;
  if (badge || video.live) {
    thumb.append(el('span', video.live ? 'badge live' : 'badge', video.live ? 'LIVE' : badge));
  }

  const textBox = el('div', 'search-item-info');
  textBox.append(
    el('h4', '', video.title),
    el('p', '', video.channel),
    el('p', '', [video.views, video.published].filter(Boolean).join(' • '))
  );

  item.append(thumb, textBox);
  item.addEventListener('click', onActivate);
  item.addEventListener('keydown', (e) => { if (e.key === 'Enter') onActivate(); });
  return item;
}

async function searchYouTube(query) {
  if (loading) return;
  loading = true;
  openRequest++;
  showResults();
  resultsType = searchType.value;
  continuation = null;
  loadMoreBtn.hidden = true;
  setStatus('Searching…');

  try {
    const result = await window.youtube.search(query, resultsType);
    resultsList.replaceChildren();
    if (!result.items.length) {
      setStatus('No results found.');
      return;
    }
    result.items.forEach((v) => resultsList.append(renderResult(v)));
    updateActive();
    sidebar.scrollTop = 0;
    continuation = result.continuation;
    loadMoreBtn.hidden = !continuation;
  } catch (err) {
    console.error('InnerTube search failed:', err);
    setStatus('Failed to load search results. Check your connection and try again.');
  } finally {
    loading = false;
  }
}

async function loadMore() {
  if (loading || !continuation) return;
  loading = true;
  loadMoreBtn.textContent = 'Loading…';

  try {
    const result = await window.youtube.searchMore(continuation, resultsType);
    const existing = new Set([...resultsList.children].map((n) => n.dataset.id));
    result.items.filter((v) => !existing.has(v.id)).forEach((v) => resultsList.append(renderResult(v)));
    continuation = result.continuation;
  } catch (err) {
    console.error('InnerTube continuation failed:', err);
  } finally {
    loading = false;
    loadMoreBtn.textContent = 'Load more';
    loadMoreBtn.hidden = !continuation;
  }
}

function runSearch() {
  const query = searchInput.value.trim();
  if (!query) return;
  const link = parsePlaylistLink(query);
  if (link) openPlaylist(link);
  else searchYouTube(query);
}

searchBtn.addEventListener('click', runSearch);
searchInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });
loadMoreBtn.addEventListener('click', loadMore);

// Infinite scroll: fetch the next page when the sidebar nears the bottom.
sidebar.addEventListener('scroll', (e) => {
  const s = e.currentTarget;
  if (s.scrollTop + s.clientHeight > s.scrollHeight - 300) {
    if (resultsView.hidden) fetchMore(shownPlaylist);
    else loadMore();
  }
});

searchInput.focus();
