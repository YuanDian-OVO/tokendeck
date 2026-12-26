'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

const tokenDeck = {
  getState: () => invoke('app:get-state'),
  addKey: (input) => invoke('keys:add', input),
  updateKey: (id, patch) => invoke('keys:update', id, patch),
  removeKey: (id) => invoke('keys:remove', id),
  setKeyEnabled: (id, enabled) => invoke('keys:set-enabled', id, enabled),
  checkKey: (id) => invoke('keys:check', id),
  queryQuota: (id) => invoke('keys:quota', id),
  discoverModels: (providerId) => invoke('models:discover', providerId),
  revealKey: (id) => invoke('keys:reveal', id),
  copyKey: (id) => invoke('keys:copy-secret', id),
  addRoute: (input) => invoke('routes:add', input),
  updateRoute: (id, patch) => invoke('routes:update', id, patch),
  setRouteEnabled: (id, enabled) => invoke('routes:set-enabled', id, enabled),
  removeRoute: (id) => invoke('routes:remove', id),
  setDefaultRoute: (id) => invoke('routes:set-default', id),
  setGatewayEnabled: (enabled) => invoke('gateway:set-enabled', enabled),
  setGatewayPort: (port) => invoke('gateway:set-port', port),
  rotateGatewayToken: () => invoke('gateway:rotate-token'),
  copyGatewayToken: () => invoke('gateway:copy-token'),
  clearRouteCooldown: (keyId, model) => invoke('gateway:clear-cooldown', keyId, model),
  clearUsage: () => invoke('usage:clear'),
  copyText: (text) => invoke('app:copy-text', text),
  openExternal: (url) => invoke('app:open-external', url),
  openDataDir: () => invoke('app:open-data-dir'),
  testDpapi: () => invoke('app:test-dpapi'),
  onStateChanged: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('state:changed', listener);
    return () => ipcRenderer.removeListener('state:changed', listener);
  }
};

contextBridge.exposeInMainWorld('tokenDeck', Object.freeze(tokenDeck));
