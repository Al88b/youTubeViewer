// Exposes a small, safe API to the page. The renderer never touches Node or IPC directly.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('youtube', {
  search: (query, type) => ipcRenderer.invoke('yt:search', query, type),
  searchMore: (continuation, type) => ipcRenderer.invoke('yt:search-more', continuation, type),
  playlist: (id, videoId) => ipcRenderer.invoke('yt:playlist', id, videoId),
  playlistMore: (continuation) => ipcRenderer.invoke('yt:playlist-more', continuation),
  videoDetails: (videoId) => ipcRenderer.invoke('yt:video-details', videoId)
});
