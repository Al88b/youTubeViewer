// Exposes a small, safe API to the page. The renderer never touches Node or IPC directly.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('youtube', {
  search: (query) => ipcRenderer.invoke('yt:search', query),
  searchMore: (continuation) => ipcRenderer.invoke('yt:search-more', continuation),
  videoDetails: (videoId) => ipcRenderer.invoke('yt:video-details', videoId)
});
