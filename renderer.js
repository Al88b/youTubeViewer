// UI logic. All YouTube data comes from window.youtube (see preload.js),
// which calls the InnerTube API from the main process. No API key required.

const searchInput = document.getElementById('search-input');
const searchBtn = document.getElementById('search-btn');
const resultsList = document.getElementById('results-list');
const loadMoreBtn = document.getElementById('load-more');
const playerContainer = document.getElementById('player');
const info = document.getElementById('video-info');

let continuation = null;
let loading = false;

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

function playVideo(video) {
  const iframe = document.createElement('iframe');
  iframe.src = `https://www.youtube-nocookie.com/embed/${video.id}?autoplay=1&rel=0&playsinline=1&origin=${encodeURIComponent(location.origin)}`;
  iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
  iframe.allowFullscreen = true;
  iframe.referrerPolicy = 'strict-origin-when-cross-origin';
  playerContainer.replaceChildren(iframe);

  document.querySelectorAll('.search-item.active').forEach((n) => n.classList.remove('active'));
  document.querySelector(`.search-item[data-id="${video.id}"]`)?.classList.add('active');

  showDetails(video);
}

async function showDetails(video) {
  // Show what we already know straight away, then fill in the rest.
  info.hidden = false;
  info.querySelector('.title').textContent = video.title;
  info.querySelector('.meta').textContent = [video.channel, video.views].filter(Boolean).join(' • ');
  info.querySelector('.description').textContent = '';
  info.querySelector('.watch-link').href = `https://www.youtube.com/watch?v=${video.id}`;

  try {
    const d = await window.youtube.videoDetails(video.id);
    if (!d.title) return;
    info.querySelector('.title').textContent = d.title;
    info.querySelector('.meta').textContent = [d.channel, d.subscribers, d.views, d.published]
      .filter(Boolean).join(' • ');
    info.querySelector('.description').textContent = d.description || '';
  } catch (err) {
    console.warn('Could not load video details:', err);
  }
}

// --- search -----------------------------------------------------------------

function renderVideo(video) {
  const item = el('div', 'search-item');
  item.dataset.id = video.id;
  item.tabIndex = 0;

  const thumb = el('div', 'thumb');
  const img = el('img');
  img.src = video.thumbnail;
  img.alt = '';
  img.loading = 'lazy';
  thumb.append(img);
  if (video.duration || video.live) {
    thumb.append(el('span', video.live ? 'badge live' : 'badge', video.live ? 'LIVE' : video.duration));
  }

  const textBox = el('div', 'search-item-info');
  textBox.append(
    el('h4', '', video.title),
    el('p', '', video.channel),
    el('p', '', [video.views, video.published].filter(Boolean).join(' • '))
  );

  item.append(thumb, textBox);
  item.addEventListener('click', () => playVideo(video));
  item.addEventListener('keydown', (e) => { if (e.key === 'Enter') playVideo(video); });
  return item;
}

async function searchYouTube(query) {
  if (loading) return;
  loading = true;
  continuation = null;
  loadMoreBtn.hidden = true;
  setStatus('Searching…');

  try {
    const result = await window.youtube.search(query);
    resultsList.replaceChildren();
    if (!result.videos.length) {
      setStatus('No results found.');
      return;
    }
    result.videos.forEach((v) => resultsList.append(renderVideo(v)));
    resultsList.parentElement.scrollTop = 0;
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
    const result = await window.youtube.searchMore(continuation);
    const existing = new Set([...resultsList.children].map((n) => n.dataset.id));
    result.videos.filter((v) => !existing.has(v.id)).forEach((v) => resultsList.append(renderVideo(v)));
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
  if (query) searchYouTube(query);
}

searchBtn.addEventListener('click', runSearch);
searchInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });
loadMoreBtn.addEventListener('click', loadMore);

// Infinite scroll: fetch the next page when the sidebar nears the bottom.
document.getElementById('sidebar').addEventListener('scroll', (e) => {
  const s = e.currentTarget;
  if (s.scrollTop + s.clientHeight > s.scrollHeight - 300) loadMore();
});

searchInput.focus();
