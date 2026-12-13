const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('worldlineDesktop', {
  platform: process.platform,
  takeLaunchPath: () => ipcRenderer.invoke('launch:takePending'),
  onLaunchPath: (callback) => ipcRenderer.on('launch:open', (_event, path) => callback(path)),
  checkEnvironment: () => ipcRenderer.invoke('adapter:checkEnvironment'),
  detectProject: (projectPath) => ipcRenderer.invoke('adapter:detectProject', projectPath),
  inspectBidsCandidate: (folderPath) => ipcRenderer.invoke('adapter:inspectBidsCandidate', folderPath),
  ensureBidsMarker: (projectPath, metadata) =>
    ipcRenderer.invoke('adapter:ensureBidsMarker', { projectPath, metadata }),
  ensurePrismMarker: (projectPath, metadata) =>
    ipcRenderer.invoke('adapter:ensurePrismMarker', { projectPath, metadata }),
  listDataFiles: (projectPath) => ipcRenderer.invoke('adapter:listDataFiles', projectPath),
  findUnnestedBidsCandidates: (projectPath, options) => ipcRenderer.invoke('adapter:findUnnestedBidsCandidates', projectPath, options),
  linkSubdatasetSource: (projectPath, relativePath) =>
    ipcRenderer.invoke('adapter:linkSubdatasetSource', { projectPath, relativePath }),
  resolveConflict: (projectPath, path, side) =>
    ipcRenderer.invoke('adapter:resolveConflict', { projectPath, path, side }),
  runCommand: (commandName, request, runId) =>
    ipcRenderer.invoke('adapter:runCommand', {
      commandName,
      request,
      runId
    }),
  cancelCommand: (runId) => ipcRenderer.invoke('adapter:cancelCommand', runId),
  checkRemote: (projectPath, ask) => ipcRenderer.invoke('adapter:checkRemote', projectPath, ask),
  onCommandActivity: (callback) => {
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on('command:activity', listener)
    return () => ipcRenderer.removeListener('command:activity', listener)
  },
  onCommandLog: (callback) => {
    const listener = (_event, lines) => callback(lines)
    ipcRenderer.on('command:log', listener)
    return () => ipcRenderer.removeListener('command:log', listener)
  },
  onCommandStep: (callback) => {
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on('command:step', listener)
    return () => ipcRenderer.removeListener('command:step', listener)
  },
  onCommandProgress: (callback) => {
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on('command:progress', listener)
    return () => ipcRenderer.removeListener('command:progress', listener)
  },
  getGitIdentity: () => ipcRenderer.invoke('identity:get'),
  setGitIdentity: (identity) => ipcRenderer.invoke('identity:set', identity),
  checkPrism: (projectPath, runId, fresh) => ipcRenderer.invoke('prism:check', projectPath, runId, fresh),
  inspectPrism: (projectPath) => ipcRenderer.invoke('prism:inspect', projectPath),
  getAppVersion: () => ipcRenderer.invoke('app:version'),
  listSshFolders: (address) => ipcRenderer.invoke('ssh:listFolders', address),
  getCapabilities: () => ipcRenderer.invoke('app:capabilities'),
  getManagedEnvStatus: () => ipcRenderer.invoke('env:status'),
  ensureManagedEnv: (runId) => ipcRenderer.invoke('env:ensure', runId),
  getUpdateStatus: () => ipcRenderer.invoke('updates:status'),
  updateValidatorNow: () => ipcRenderer.invoke('updates:validator-now'),
  skipUpdateNotice: ({ tool, version }) => ipcRenderer.invoke('updates:skip', { tool, version }),
  onUpdatesChanged: (callback) => {
    const listener = () => callback()
    ipcRenderer.on('updates:changed', listener)
    return () => ipcRenderer.removeListener('updates:changed', listener)
  },
  listDatasets: (projectPath) => ipcRenderer.invoke('adapter:listDatasets', projectPath),
  leaveOutOfCheck: (projectPath, path) => ipcRenderer.invoke('adapter:leaveOutOfCheck', { projectPath, path }),
  ignoreOsNoiseFiles: (projectPath) => ipcRenderer.invoke('adapter:ignoreOsNoiseFiles', projectPath),
  readGitignore: (projectPath, relativeDatasetPath) =>
    ipcRenderer.invoke('adapter:readGitignore', { projectPath, relativeDatasetPath }),
  addIgnorePatterns: (projectPath, relativeDatasetPaths, patterns) =>
    ipcRenderer.invoke('adapter:addIgnorePatterns', { projectPath, relativeDatasetPaths, patterns }),
  listBranches: (projectPath) => ipcRenderer.invoke('adapter:listBranches', projectPath),
  analysisInfo: (projectPath) => ipcRenderer.invoke('analysis:info', projectPath),
  startAnalysis: (projectPath, name) => ipcRenderer.invoke('analysis:start', projectPath, name),
  markAnalysis: (projectPath, branch, on) => ipcRenderer.invoke('analysis:mark', projectPath, branch, on),
  openAnalysis: (projectPath, branch, runId) => ipcRenderer.invoke('analysis:open', projectPath, branch, runId),
  openRawData: (projectPath) => ipcRenderer.invoke('analysis:openRaw', projectPath),
  getNewRawData: (projectPath, runId) => ipcRenderer.invoke('analysis:getRaw', projectPath, runId),
  getLastCommit: (projectPath) => ipcRenderer.invoke('adapter:getLastCommit', projectPath),
  getWorkingTreeStatus: (projectPath) => ipcRenderer.invoke('adapter:getWorkingTreeStatus', projectPath),
  getDeletionPreview: (projectPath) => ipcRenderer.invoke('adapter:getDeletionPreview', projectPath),
  deleteProject: (payload) => ipcRenderer.invoke('adapter:deleteProject', payload),
  listRecentCommits: (projectPath, options) =>
    ipcRenderer.invoke('adapter:listRecentCommits', {
      projectPath,
      options
    }),
  getLastSaveOfFile: (projectPath, relativePath) =>
    ipcRenderer.invoke('adapter:getLastSaveOfFile', { projectPath, relativePath }),
  getCommitDetails: (projectPath, commitHash) =>
    ipcRenderer.invoke('adapter:getCommitDetails', { projectPath, commitHash }),
  getFileDiff: (projectPath, request) => ipcRenderer.invoke('adapter:getFileDiff', { projectPath, request }),
  listChangesSince: (projectPath, commitHash) => ipcRenderer.invoke('adapter:listChangesSince', { projectPath, commitHash }),
  readDatasetDescription: (projectPath) => ipcRenderer.invoke('adapter:readDatasetDescription', projectPath),
  readTopLevelDocs: (projectPath) => ipcRenderer.invoke('adapter:readTopLevelDocs', projectPath),
  listOwnTags: (projectPath) => ipcRenderer.invoke('adapter:listOwnTags', projectPath),
  getProjectHealth: (projectPath) => ipcRenderer.invoke('adapter:getProjectHealth', projectPath),
  clearRepositoryLock: (projectPath) => ipcRenderer.invoke('adapter:clearRepositoryLock', projectPath),
  prepareFolderRemote: (projectPath, remoteName, folderPath) =>
    ipcRenderer.invoke('adapter:prepareFolderRemote', { projectPath, remoteName, folderPath }),
  prepareSubjectRemotes: (projectPath, remoteName, favorites) =>
    ipcRenderer.invoke('adapter:prepareSubjectRemotes', { projectPath, remoteName, favorites }),
  trackRemote: (projectPath, remoteName, accepts) => ipcRenderer.invoke('adapter:trackRemote', { projectPath, remoteName, accepts }),
  setSourceAccepts: (projectPath, value) => ipcRenderer.invoke('adapter:setSourceAccepts', { projectPath, value }),
  clearSourceAccepts: (projectPath) => ipcRenderer.invoke('adapter:clearSourceAccepts', projectPath),
  getWorkspaceRoot: () => ipcRenderer.invoke('app:getWorkspaceRoot'),
  pickDirectory: (options) => ipcRenderer.invoke('dialog:pickDirectory', options),
  listFileEntries: (rootPath, options) =>
    ipcRenderer.invoke('fs:listEntries', {
      rootPath,
      ...(options ?? {})
    }),
  revealPath: (targetPath) => ipcRenderer.invoke('fs:revealPath', targetPath),
  setWatchedProject: (projectPath) => ipcRenderer.invoke('watch:setActiveProject', projectPath),
  onFilesChanged: (callback) => {
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on('watch:changed', listener)
    return () => ipcRenderer.removeListener('watch:changed', listener)
  }
})