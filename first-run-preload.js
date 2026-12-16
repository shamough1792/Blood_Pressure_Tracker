const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('firstRunSetup', {
    selectBackup: () => ipcRenderer.invoke('first-run:select-backup'),
    complete: options => ipcRenderer.invoke('first-run:complete', options),
    onStatus: callback => {
        const listener = (_event, message) => callback(message);
        ipcRenderer.on('first-run:status', listener);
        return () => ipcRenderer.removeListener('first-run:status', listener);
    }
});
