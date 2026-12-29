import { addFavorite, removeFavorite, cleanFavorites, favoriteTarget } from './favorites.js'
import {
  computeDatasetGating,
  computeAnnexToolGating,
  FREE_UP_SPACE_TITLE,
  filesToolbarVisibility,
  computeRemoteGating,
  remoteNameForProject,
  computeSyncSectionVisible,
  computeSyncActionsQuietMessage,
  computeDataPanelGating
} from './button-gating.js'
import { formatBytes, renderDataPanel } from './data-panel.js'
import { buildFilterGroups, listable, selectFiles, setGroup, summarize, toggleValue } from './data-selection.js'
import {
  describeActionNote, describeGetAll, canRunReckless, describeRecklessDialog, isDeleteWord, needsRecklessOffer, panelMatchesProject, planGetAll, planPaths,
  runSelectedBatches, runStillCurrent, startSequence
} from './data-actions.js'
import { openNeuroRepoAddress } from './openneuro-url.js'
import { placeAddress } from './known-places.js'
import { deleteRefusedNote, describeDeletionRisk, describeFolderSize, projectNameMatches, withoutProject } from './delete-project-view.js'
import { previewPaths } from './reckless-preview.js'
import { escapeHtml } from './escape-html.js'
import { appendLog } from './command-log.js'
import { describeUpdates } from './update-notice.js'
import { setupBadge, setupGroups, startNotice } from './setup-badge.js'
import { changeSignature, checkingElapsedText, badgeVisibility, describeFolders, describeSaveValidity, describeTypeBadge, describeValidity, moreProblemsLine, projectKind, notSentText, describeSyncScope, saveButtonLabels } from './project-card.js'
import { rowDataActions } from './row-data-actions.js'
import { quarterTurn } from './logo-turn.js'
import { joinProjectPath, existingFolderProblem, describeFoundStudy, markerFailedNote, asksIfBids } from './project-path.js'
import { summarizeFsck, integrityHeadline } from './integrity.js'
import { displayCommand, isRunCommit, parseRunRecord } from './run-record.js'
import { citationText, originNote } from './provenance.js'
import { renderActionButton, renderAnnexBadge, renderChangeMarker, renderFilesLegend } from './file-badges.js'
import { computeSaveGating, deletedNestedFolders, reconcileSelection, unsavedLeftovers } from './save-gating.js'
import { changeLabel, historyText } from './plain-words.js'
import { friendlyIpcError, mergeBannerModel, mergeBlockReason, mergeCandidates, mergeSelection } from './merge-ui.js'
import {
  branchRows, branchesToOffer, describeView, displayName, markConfirmText, markedText, newAnalysisProblem, proposedName, viewWords,
  rawDataBanner
} from './analysis-view.js'
import { isHiddenInView } from './view-filter.js'
import { DIFF_DEFAULT_LINES, DIFF_MAX_LINES, renderDiffHtml } from './diff-view.js'
import { linesOf, defaultRunMessage, computeRunGating } from './run-dialog.js'
import { identityMissingResult, shouldBlockForIdentity } from './identity-guard.js'
import { createRefreshQueue, reusePendingFetch } from './latest-wins.js'
import { afterDelay } from './busy-delay.js'
import {
  cancelledResult,
  createRunId,
  formatActivityLine,
  createCalmText,
  describeActivity,
  formatDurationLine,
  formatFolderProgress,
  formatProgress,
  parseNestProgress,
  renderRunningRows,
  shouldShowUserErrorMessage,
  shouldStopSequence
} from './run-activity.js'
import {
  computeStatusLine,
  computeAttentionRows
} from './project-health-chips.js'
import { withSessionAnswer, isSourceRefusal, settingState, settingAction, REFUSED_PUBLISH_MESSAGE } from './source-accepts.js'
import { formatAge } from './relative-age.js'
import { createLastSaveRefresher } from './last-save.js'
import { publishChecklist } from './publish-check.js'
import { describeSync, describeCheck, remoteSettingsState, noteIfCurrent } from './sync-cards.js'
import { nextTabIndex, saveTabMarker, keepTabOrientation } from './tab-keys.js'
import { trapFocus } from './dialog-focus.js'
import { messageBody, saveMessage, suggestMessage, vagueMessageNudge } from './message-suggestion.js'
import { isSaveShortcut } from './save-shortcut.js'

const api = window.worldlineDesktop

const refreshLastCommitMeta = createLastSaveRefresher({
  getLastCommit: (projectPath) => api.getLastCommit(projectPath),
  show: (text, tone, tooltip) => setLastCommitMeta(text, tone, tooltip)
})

// What the environment and identity checks found so far; undefined means not known yet.
const setupFacts = {}

const state = {
  addRemotePlace: null, // the quick choice picked in Add a Remote, or null for the ordinary form
  canRun: false, // the administrator switch, from the main process
  runFormProject: '', // the project the Run & record form was typed for
  currentBranch: null,
  detachedHead: false,
  localBranches: [],
  analysis: null, // api.analysisInfo of the open project, or null
  view: null, // describeView of what is shown
  viewInfo: null, // what renderView was last given
  switching: false, // another folder is being opened: nothing is claimed, committed or sent
  pendingView: null, // what a click asked for, shown until it is there
  saveTabNeeds: { mergeInProgress: false, unsent: false }, // what waits on the Save tab; set where the banner and the rows are drawn
  gitIdentity: null,
  rootProjectPath: null,
  rootProjectClassification: 'unknown',
  currentProjectClassification: 'unknown',
  fileListing: null,
  fileBrowserProject: null,
  fileOpenDirs: new Set(),
  requestTokens: {
    datasets: 0,
    files: 0,
    branches: 0,
    workingTree: 0,
    projectHealth: 0,
    timeMachineHistory: 0,
    timeMachineDetail: 0
  },
  recentProjects: [],
  recentProjectEmojiByPath: {},
  recentProjectTitleByPath: {},
  serverCheck: null,
  workingTreeSnapshot: null,
  selectedChangedPaths: new Set(),
  hasExplicitChangedSelection: false,
  pendingCommands: new Set(),
  activeRuns: new Map(),
  sequenceStopRequested: false,
  projectHealthSnapshot: null,
  sourceNotSure: new Set(), // projects where the person said "Not sure" this session; never stored
  pendingHealthFetch: null,
  datasets: [],
  datasetsRootPath: null,
  selectedIgnoreScopePaths: new Set(),
  watchRefreshPending: false,
  timeMachineCommits: [],
  timeMachineLimit: 50,
  timeMachineSelectedHash: null,
  timeMachineFile: null, // the file whose "How was this file made?" led to the shown save
  timeMachineDetails: null,
  timeMachineProjectPath: null,
  openDiffs: new Map(),
  openDiffsProject: null,
  openDiffLines: new Map(),
  diffsLoadedForSnapshot: null,
  diffRefreshGeneration: 0,
  headerProjectPath: null,
  rootProjectIsBids: false,
  // Choose data panel. unsafePaths: what a normal drop could not remove (offered to the delete-anyway dialog).
  dataSequence: { running: false }, // one Choose data / Get all sequence at a time, whichever project
  dataPanel: { project: null, files: [], selection: {}, unsafePaths: [], unsafeProject: null },
  rootProjectPrism: null,
  rootProjectCheck: null,
  ownVersionCount: null, // versions this person marked; null = not known
  projectDescription: null, // License and Authors from dataset_description.json; null = no such file
  topLevelDocs: null, // { readme, license } files in the top folder; null = not known
  rootProjectCheckedSignature: null,
  createProjectBidsCandidate: null,
  bidsChoicePath: null // the folder "This is a BIDS study" was offered for: a tick never carries over to another
}

const BIDS_PROCEDURE = 'text2git'

const MAX_RECENT_PROJECTS = 8
const RECENT_PROJECTS_STORAGE_KEY = 'worldlineDesktop.recentProjects'
const RECENT_PROJECT_EMOJIS_STORAGE_KEY = 'worldlineDesktop.recentProjectEmojis'
const RECENT_PROJECT_TITLES_STORAGE_KEY = 'worldlineDesktop.recentProjectTitles'
const BIDS_AUTO_NEST_STORAGE_KEY = 'worldlineDesktop.bidsAutoNest'
const PROJECT_EMOJI_CHOICES = ['🧪', '🧬', '🧠', '🛰️', '📊', '📁', '📝', '🔬', '🗂️', '🧭', '📚', '🦉']

// Declared up here: the first render runs while this module is still loading.
let checkingTimer = null

const elements = {
  recentProjectsOutput: document.getElementById('recent-projects-output'),
  clearRecentProjectsButton: document.getElementById('clear-recent-projects'),
  createSourceNewRadio: document.getElementById('create-source-new'),
  createSourceRemoteRadio: document.getElementById('create-source-remote'),
  createSourceExistingRadio: document.getElementById('create-source-existing'),
  createProjectNameRow: document.getElementById('create-project-name-row'),
  createProjectPathLabel: document.getElementById('create-project-path-label'),
  createProjectKindRow: document.getElementById('create-project-kind-row'),
  createPrismDetails: document.getElementById('create-prism-details'),
  createPrismAuthors: document.getElementById('create-prism-authors'),
  createPrismKeywords: document.getElementById('create-prism-keywords'),
  createProjectFoundBids: document.getElementById('create-project-found-bids'),
  createProjectFoundBidsRow: document.getElementById('create-project-found-bids-row'),
  createRemoteSourcePanel: document.getElementById('create-remote-source-panel'),
  createProjectPathHint: document.getElementById('create-project-path-hint'),
  getRemoteModeUrlRadio: document.getElementById('get-remote-mode-url'),
  getRemoteModeNetworkRadio: document.getElementById('get-remote-mode-network'),
  getRemoteUrlPanel: document.getElementById('get-remote-url-panel'),
  getRemoteNetworkPanel: document.getElementById('get-remote-network-panel'),
  getRemoteSourceUrl: document.getElementById('get-remote-source-url'),
  getRemoteUrlSuggestion: document.getElementById('get-remote-url-suggestion'),
  getRemoteUrlSuggestionText: document.getElementById('get-remote-url-suggestion-text'),
  getRemoteUrlUse: document.getElementById('get-remote-url-use'),
  getRemoteSourceNetwork: document.getElementById('get-remote-source-network'),
  pickGetRemoteNetworkPathButton: document.getElementById('pick-get-remote-network-path'),
  openSettingsButton: document.getElementById('open-settings'),
  setupBadge: document.getElementById('setup-badge'),
  closeSettingsButton: document.getElementById('close-settings'),
  settingsCard: document.getElementById('settings-card'),
  setupYou: document.getElementById('setup-you'),
  setupYouState: document.getElementById('setup-you-state'),
  setupProject: document.getElementById('setup-project'),
  setupProjectState: document.getElementById('setup-project-state'),
  setupTools: document.getElementById('setup-tools'),
  setupToolsState: document.getElementById('setup-tools-state'),
  projectPath: document.getElementById('project-path'),
  pickProjectPathButton: document.getElementById('pick-project-path'),
  commandProjectPath: document.getElementById('command-project-path'),
  pickCommandProjectPathButton: document.getElementById('pick-command-project-path'),
  currentProjectPath: document.getElementById('current-project-path'),
  currentProjectIcon: document.getElementById('current-project-icon'),
  currentProjectTitleInput: document.getElementById('current-project-title-input'),
  currentProjectNestedInfo: document.getElementById('current-project-nested-info'),
  currentProjectCheckNote: document.getElementById('current-project-check-note'),
  currentProjectBadge: document.getElementById('current-project-badge'),
  currentProjectBidsBadge: document.getElementById('current-project-bids-badge'),
  savePanel: document.getElementById('save-checkpoint-panel'),
  saveStepValid: document.getElementById('save-step-valid'),
  saveValidityText: document.getElementById('save-validity-text'),
  saveValidityBusy: document.getElementById('save-validity-busy'),
  saveValidityElapsed: document.getElementById('save-validity-elapsed'),
  saveValidityProblems: document.getElementById('save-validity-problems'),
  saveValidityLeaveOutHint: document.getElementById('save-validity-leaveout-hint'),
  saveValidityRecheck: document.getElementById('save-validity-recheck'),
  messageNudge: document.getElementById('message-nudge'),
  saveTipsToggle: document.getElementById('save-tips-toggle'),
  commandLogToggle: document.getElementById('command-log-toggle'),
  commandLog: document.getElementById('command-log'),
  commandLogOutput: document.getElementById('command-log-output'),
  sourceAcceptsSelect: document.getElementById('source-accepts-select'),
  sourceAcceptsProject: document.getElementById('source-accepts-project'),
  sourceAcceptsReason: document.getElementById('source-accepts-reason'),
  currentProjectPrismBadge: document.getElementById('current-project-prism-badge'),
  switchProjectButton: document.getElementById('switch-project'),
  onboardingGroup: document.getElementById('onboarding-group'),
  onboardingTiles: Array.from(document.querySelectorAll('#onboarding-group .onboarding-tile')),
  projectStrip: document.getElementById('project-strip'),
  projectNavGroup: document.getElementById('project-nav-group'),
  appHeader: document.getElementById('app-header'),
  continueProjectButton: document.getElementById('continue-project'),
  continueProjectName: document.getElementById('continue-project-name'),
  continueProjectError: document.getElementById('continue-project-error'),
  useSuggestionButton: document.getElementById('use-suggestion'),
  projectHome: document.getElementById('project-home'),
  attentionRows: document.getElementById('attention-rows'),
  lastActionDetails: document.getElementById('last-action-details'),
  projectNavTiles: Array.from(document.querySelectorAll('#project-nav-group .onboarding-tile')),
  projectNavTileSync: document.getElementById('project-nav-tile-sync'),
  saveTabMarker: document.getElementById('save-tab-marker'),
  saveTabMarkerText: document.getElementById('save-tab-marker-text'),
  projectStatusLine: document.getElementById('project-status-line'),
  lastActionState: document.getElementById('last-action-state'),
  lastActionCopy: document.getElementById('last-action-copy'),
  lastCommitMeta: document.getElementById('last-commit-meta'),
  createProjectPath: document.getElementById('create-project-path'),
  createProjectName: document.getElementById('create-project-name'),
  createProjectTarget: document.getElementById('create-project-target'),
  pickCreateProjectPathButton: document.getElementById('pick-create-project-path'),
  createProjectButton: document.getElementById('create-project'),
  createProjectOutput: document.getElementById('create-project-output'),
  branchSelect: document.getElementById('branch-select'),
  refreshBranchesButton: document.getElementById('refresh-branches'),
  switchBranchButton: document.getElementById('switch-branch'),
  mergeBranchSelect: document.getElementById('merge-branch-select'),
  mergeBranchButton: document.getElementById('merge-branch'),
  mergeBanner: document.getElementById('merge-banner'),
  mergeBannerTitle: document.getElementById('merge-banner-title'),
  mergeSummary: document.getElementById('merge-summary'),
  mergeConflictList: document.getElementById('merge-conflict-list'),
  mergeCancelButton: document.getElementById('merge-cancel'),
  mergeFinishButton: document.getElementById('merge-finish'),
  createBranchButton: document.getElementById('create-branch'),
  newBranchNameInput: document.getElementById('new-branch-name'),
  branchStatus: document.getElementById('branch-status'),
  parallelWork: document.getElementById('parallel-work'),
  newAnalysisName: document.getElementById('new-analysis-name'),
  startAnalysisButton: document.getElementById('start-analysis'),
  analysisList: document.getElementById('analysis-list'),
  analysisStatus: document.getElementById('analysis-status'),
  analysisFolderNote: document.getElementById('analysis-folder-note'),
  getRawDataButton: document.getElementById('get-raw-data'),
  viewBanner: document.getElementById('view-banner'),
  viewSwitch: document.getElementById('view-switch'),
  viewRaw: document.getElementById('view-raw'),
  viewRawLabel: document.getElementById('view-raw-label'),
  viewAnalysisLabel: document.getElementById('view-analysis-label'),
  viewAnalysis: document.getElementById('view-analysis'),
  viewAnalysisButton: document.getElementById('view-analysis-button'),
  viewAnalysisName: document.getElementById('view-analysis-name'),
  viewAnalysisList: document.getElementById('view-analysis-list'),
  saveView: document.getElementById('save-view'),
  changedFilesOutput: document.getElementById('changed-files-output'),
  changedFilesRefreshButton: document.getElementById('changed-files-refresh'),
  changedFilesSelectAllButton: document.getElementById('changed-files-select-all'),
  changedFilesSelectNoneButton: document.getElementById('changed-files-select-none'),
  changedFilesHint: document.getElementById('changed-files-hint'),
  ignoreRulesScopeRoot: document.getElementById('ignore-rules-scope-root'),
  ignoreRulesScopeSelectAllButton: document.getElementById('ignore-rules-scope-select-all'),
  ignoreRulesScopeSelectNoneButton: document.getElementById('ignore-rules-scope-select-none'),
  ignoreRulesScopeDetails: document.getElementById('ignore-rules-scope-details'),
  ignoreRulesScopeSummaryLabel: document.getElementById('ignore-rules-scope-summary-label'),
  ignoreRulesScopeTree: document.getElementById('ignore-rules-scope-tree'),
  ignoreRulesPatterns: document.getElementById('ignore-rules-patterns'),
  ignoreRulesApplyButton: document.getElementById('ignore-rules-apply'),
  ignoreRulesAddOsJunkButton: document.getElementById('ignore-rules-add-os-junk'),
  ignoreRulesOutput: document.getElementById('ignore-rules-output'),
  saveProjectButton: document.getElementById('save-project'),
  saveLocalButton: document.getElementById('save-local-project'),
  syncActionsStrip: document.getElementById('sync-actions-strip'),
  syncActionsQuiet: document.getElementById('sync-actions-quiet'),
  syncRemoteLine: document.getElementById('sync-remote-line'),
  syncScopeNote: document.getElementById('sync-scope-note'),
  syncStatusLine: document.getElementById('sync-status-line'),
  syncCheckNow: document.getElementById('sync-check-now'),
  publishChecklist: document.getElementById('publish-checklist'),
  syncVersionOutput: document.getElementById('sync-version-output'),
  syncUpdateHelp: document.getElementById('sync-update-help'),
  syncUpdateCount: document.getElementById('sync-update-count'),
  syncPublishHelp: document.getElementById('sync-publish-help'),
  syncPublishCount: document.getElementById('sync-publish-count'),
  verifyDataButton: document.getElementById('verify-data'),
  verifyOutput: document.getElementById('verify-output'),
  updateProjectButton: document.getElementById('update-project'),
  publishProjectButton: document.getElementById('publish-project'),
  disconnectRemoteButton: document.getElementById('disconnect-remote'),
  openRemoteSettingsButton: document.getElementById('open-remote-settings'),
  setupRemoteHeading: document.getElementById('setup-remote-heading'),
  setupRemoteLine: document.getElementById('setup-remote-line'),
  setupRemoteReason: document.getElementById('setup-remote-reason'),
  setupRemoteNote: document.getElementById('setup-remote-note'),
  setupRemoteFieldset: document.getElementById('setup-remote-fieldset'),
  openActiveFolderButton: document.getElementById('open-active-folder'),
  refreshFilesButton: document.getElementById('refresh-files'),
  filesSearchInput: document.getElementById('files-search'),
  filesShowRaw: document.getElementById('files-show-raw'),
  filesShowRawLabel: document.getElementById('files-show-raw-label'),
  message: document.getElementById('message'),
  messageDetails: document.getElementById('message-details'),
  startRecent: document.getElementById('start-recent'),
  recentProjectsTitle: document.getElementById('recent-projects-title'),
  messageFieldLabel: document.getElementById('message-field-label'),
  projectActionsTitle: document.getElementById('project-actions-title'),
  saveGuidance: document.getElementById('save-guidance'),
  checkEnvButton: document.getElementById('check-env'),
  projectNavTileRun: document.getElementById('project-nav-tile-run'),
  runForm: document.getElementById('run-form'),
  runCommand: document.getElementById('run-command'),
  runInputs: document.getElementById('run-inputs'),
  runOutputs: document.getElementById('run-outputs'),
  runMessage: document.getElementById('run-message'),
  runHint: document.getElementById('run-hint'),
  runSubmit: document.getElementById('run-submit'),
  identityOverlay: document.getElementById('identity-overlay'),
  identityForm: document.getElementById('identity-form'),
  identityName: document.getElementById('identity-name'),
  identityEmail: document.getElementById('identity-email'),
  identityError: document.getElementById('identity-error'),
  identityLaterButton: document.getElementById('identity-later'),
  identitySummary: document.getElementById('identity-summary'),
  identityOpenButton: document.getElementById('identity-open'),
  detectProjectButton: document.getElementById('detect-project'),
  appShell: document.querySelector('.app-shell'),
  globalBusyOverlay: document.getElementById('global-busy-overlay'),
  globalBusyText: document.getElementById('global-busy-text'),
  globalBusyStop: document.getElementById('global-busy-stop'),
  globalBusyBarFill: document.getElementById('global-busy-bar-fill'),
  environmentOutput: document.getElementById('environment-output'),
  prismEnvStatus: document.getElementById('prism-env-status'),
  prismUpdateStatus: document.getElementById('prism-update-status'),
  updateNotice: document.getElementById('update-notice'),
  prismEnvInstall: document.getElementById('prism-env-install'),
  startNotice: document.getElementById('start-notice'),
  startNoticeText: document.getElementById('start-notice-text'),
  startNoticeButton: document.getElementById('start-notice-button'),
  prismEnvCancel: document.getElementById('prism-env-cancel'),
  prismEnvTechnical: document.getElementById('prism-env-technical'),
  prismEnvTechnicalText: document.getElementById('prism-env-technical-text'),
  classificationOutput: document.getElementById('classification-output'),
  commandOutput: document.getElementById('command-output'),
  filesOutput: document.getElementById('files-output'),
  filesGetAllButton: document.getElementById('files-get-all'),
  dataPanelSection: document.getElementById('data-panel-section'),
  dataPanelBody: document.getElementById('data-panel-body'),
  dataPanelFreeSummary: document.getElementById('data-panel-free-summary'),
  dataPanelNote: document.getElementById('data-panel-note'),
  dataRecklessOffer: document.getElementById('data-reckless-offer'),
  dataRecklessOpen: document.getElementById('data-reckless-open'),
  deleteProjectOpen: document.getElementById('delete-project-open'),
  deleteProjectNote: document.getElementById('delete-project-note'),
  deleteProjectOverlay: document.getElementById('delete-project-overlay'),
  sshBrowseOverlay: document.getElementById('ssh-browse-overlay'),
  favoritesList: document.getElementById('favorites-list'),
  favoritesName: document.getElementById('favorites-name'),
  favoritesAddress: document.getElementById('favorites-address'),
  favoritesAdd: document.getElementById('favorites-add'),
  favoritesNote: document.getElementById('favorites-note'),
  urlFavorites: document.getElementById('url-favorites'),
  networkFavorites: document.getElementById('network-favorites'),
  sshBrowsePath: document.getElementById('ssh-browse-path'),
  sshBrowseNote: document.getElementById('ssh-browse-note'),
  sshBrowseList: document.getElementById('ssh-browse-list'),
  sshBrowseCancel: document.getElementById('ssh-browse-cancel'),
  sshBrowseUse: document.getElementById('ssh-browse-use'),
  deleteProjectForm: document.getElementById('delete-project-form'),
  deleteProjectFolder: document.getElementById('delete-project-folder'),
  deleteProjectSize: document.getElementById('delete-project-size'),
  deleteProjectRisk: document.getElementById('delete-project-risk'),
  deleteProjectWarnings: document.getElementById('delete-project-warnings'),
  deleteProjectNameLabel: document.getElementById('delete-project-name-label'),
  deleteProjectName: document.getElementById('delete-project-name'),
  deleteProjectCancel: document.getElementById('delete-project-cancel'),
  deleteProjectConfirm: document.getElementById('delete-project-confirm'),
  recklessOverlay: document.getElementById('reckless-overlay'),
  recklessForm: document.getElementById('reckless-form'),
  recklessCount: document.getElementById('reckless-count'),
  recklessPaths: document.getElementById('reckless-paths'),
  recklessWord: document.getElementById('reckless-word'),
  recklessConfirm: document.getElementById('reckless-confirm'),
  recklessCancel: document.getElementById('reckless-cancel'),
  filesFreeAllButton: document.getElementById('files-free-all'),
  remoteInfo: document.getElementById('remote-info'),
  addRemote: document.getElementById('add-remote'),
  addRemoteModeFolder: document.getElementById('add-remote-mode-folder'),
  addRemoteModeUrl: document.getElementById('add-remote-mode-url'),
  addRemotePlaceOpenNeuro: document.getElementById('add-remote-place-openneuro'),
  addRemotePlaceFields: document.getElementById('add-remote-place-fields'),
  addRemoteDatasetId: document.getElementById('add-remote-dataset-id'),
  addRemoteDatasetMessage: document.getElementById('add-remote-dataset-message'),
  addRemoteAccessWrite: document.getElementById('add-remote-access-write'),
  addRemoteLocation: document.getElementById('add-remote-location'),
  addRemoteBrowse: document.getElementById('add-remote-browse'),
  addRemoteName: document.getElementById('add-remote-name'),
  addRemoteConnect: document.getElementById('add-remote-connect'),
  bidsAutoNestToggle: document.getElementById('bids-auto-nest-toggle'),
  runningCommands: document.getElementById('running-commands'),
  timeMachineHistoryOutput: document.getElementById('tm-history-output'),
  timeMachineLoadMoreButton: document.getElementById('tm-load-more'),
  timeMachineDetail: document.getElementById('tm-detail'),
  timeMachineCompareButton: document.getElementById('tm-compare'),
  timeMachineCompareOutput: document.getElementById('tm-compare-output'),
  timeMachineDetailOutput: document.getElementById('tm-detail-output'),
  timeMachineCloseDetailButton: document.getElementById('tm-close-detail'),
  timeMachineBranchName: document.getElementById('tm-branch-name'),
  timeMachineBranchFromHereButton: document.getElementById('tm-branch-from-here'),
  timeMachineActionOutput: document.getElementById('tm-action-output'),
  timeMachineVersionName: document.getElementById('tm-version-name'),
  timeMachineMarkVersionButton: document.getElementById('tm-mark-version')
}

loadRecentProjects()
await seedWorkspacePath()
// Never auto-load a project on start. Only "Latest Projects" and "Open
// Project" should be visible until the user explicitly opens, clones, or
// picks a recent one — every other card stays hidden until then.
elements.commandProjectPath.value = ''
// Wired before the first header render below: it selects the Save tab.
const selectOnboardingTile = wireTileGroup(elements.onboardingTiles, 'onboardingTarget')
const selectProjectTile = wireTileGroup(elements.projectNavTiles, 'navTarget', { required: true })
const DEFAULT_TOOL = 'project-home'
// The tabs are a row below 980 px (the same width as the layout rule in styles.css).
keepTabOrientation(document.querySelector('#project-nav-group [role="tablist"]'), window.matchMedia('(max-width: 980px)'))

setCurrentProjectHeader('', 'unknown')
updateSaveButtonState()
api.getAppVersion().then((version) => {
  document.querySelectorAll('[data-app-version]').forEach((el) => { el.textContent = version })
})
initBidsAutoNestToggle()
initSaveTipsToggle()
initCommandLog()
document.documentElement.style.setProperty('--logo-turn', `${quarterTurn()}deg`)

wireFolderPicker(elements.pickProjectPathButton, elements.projectPath, {
  title: 'Select project folder',
  mirrorTo: elements.commandProjectPath,
  setAsCurrentProject: true
})

wireFolderPicker(elements.pickCommandProjectPathButton, elements.commandProjectPath, {
  title: 'Select command project folder',
  setAsCurrentProject: true
})

wireFolderPicker(elements.pickGetRemoteNetworkPathButton, elements.getRemoteSourceNetwork, {
  title: 'Select network or local source folder',
  purpose: 'source', // read from, never opened as a project: no trust prompt
  beforePick: (input) => (/^\s*ssh:\/\//i.test(input.value) ? sshBrowse(input) : false) // a server address is browsed over ssh, not in the system dialog
})

const createMode = () =>
  elements.createSourceRemoteRadio.checked ? 'remote' : elements.createSourceExistingRadio.checked ? 'existing' : 'new'

// The folder the click is about: location/name, or the study folder itself.
function createTargetPath() {
  if (createMode() !== 'existing') return joinProjectPath(elements.createProjectPath.value, elements.createProjectName.value)
  const path = elements.createProjectPath.value.trim()
  return path ? { path } : { error: 'Choose your study folder first.' }
}

function updateCreateProjectTarget() {
  const { path } = createTargetPath()
  state.createProjectBidsCandidate = null
  elements.createProjectFoundBidsRow.hidden = true
  elements.createProjectTarget.textContent = path && createMode() !== 'existing' ? `Will be created at: ${path}` : ''
  return path
}

async function onCreateProjectTargetChanged() {
  const path = updateCreateProjectTarget()
  if (!path) return
  const mode = createMode()
  await checkCreateProjectBidsCandidate(path)
  // a later keystroke or choice may have moved on while the folder was being inspected
  if (createTargetPath().path !== path || createMode() !== mode) return
  const problem = existingFolderProblem(state.createProjectBidsCandidate, { mode })
  if (mode === 'existing') elements.createProjectTarget.textContent = problem || describeFoundStudy(state.createProjectBidsCandidate)
  else if (problem) elements.createProjectTarget.textContent = `Will be created at: ${path} — ${problem}`
  offerBidsChoice(path, mode)
}

function offerBidsChoice(path, mode) {
  const asks = mode === 'existing' && asksIfBids(state.createProjectBidsCandidate)
  if (asks && state.bidsChoicePath !== path) {
    state.bidsChoicePath = path
    elements.createProjectFoundBids.checked = false
  }
  elements.createProjectFoundBidsRow.hidden = !asks
}

wireFolderPicker(elements.pickCreateProjectPathButton, elements.createProjectPath, {
  title: 'Select the folder the new project goes in',
  onSelected: onCreateProjectTargetChanged
})

elements.createProjectPath.addEventListener('input', updateCreateProjectTarget)
elements.createProjectPath.addEventListener('blur', onCreateProjectTargetChanged)
elements.createProjectName.addEventListener('input', updateCreateProjectTarget)
elements.createProjectName.addEventListener('blur', onCreateProjectTargetChanged)

elements.recentProjectsOutput.addEventListener('click', async (event) => {
  const target = event.target.closest('[data-recent-project-path]')
  if (!target) {
    return
  }

  const projectPath = target.getAttribute('data-recent-project-path')?.trim()
  if (!projectPath) {
    return
  }

  await openFromStart(projectPath, target.textContent)
})

elements.continueProjectButton.addEventListener('click', async () => {
  await openFromStart(state.recentProjects[0], elements.continueProjectName.textContent)
})

async function openFromStart(projectPath, name) {
  elements.continueProjectError.hidden = true
  await openRecentProject(projectPath)
  // The status pill lives in the (still hidden) project strip, so a failure must be said here.
  if (elements.projectStrip.hidden) {
    elements.continueProjectError.textContent = `Could not open ${name}. Check that its folder still exists (for example that the drive is connected) and that you accepted the trust prompt.`
    elements.continueProjectError.hidden = false
  }
}

async function openRecentProject(projectPath) {
  setLastActionState('Switching to recent project...', 'idle')
  elements.projectPath.value = projectPath
  // detectProjectType makes it the active folder, once it is open.
  // Don't set the header before detectProjectType: that call awaits
  // adapter:detectProject, which is what authorizes projectPath in main.js.
  // Setting the header first fires refreshLastCommitMeta/refreshProjectHealth
  // against an as-yet-unauthorized root and races the real authorization.
  await detectProjectType(projectPath)
}

elements.switchProjectButton.addEventListener('click', () => {
  setOnboardingExpanded(true)
})

elements.clearRecentProjectsButton.addEventListener('click', () => {
  state.recentProjects = []
  persistRecentProjects()
  renderRecentProjects()
  setLastActionState('Recent project list cleared.', 'idle')
})

elements.changedFilesRefreshButton.addEventListener('click', () => void refreshWorkingTreeStatus(state.rootProjectPath))

elements.changedFilesSelectAllButton.addEventListener('click', () => {
  const filePaths = (state.workingTreeSnapshot?.files ?? []).map((entry) => entry.path)
  state.selectedChangedPaths = new Set(filePaths)
  state.hasExplicitChangedSelection = true
  renderChangedFilesSelection()
  updateSaveButtonState()
})

elements.changedFilesSelectNoneButton.addEventListener('click', () => {
  state.selectedChangedPaths = new Set()
  state.hasExplicitChangedSelection = true
  renderChangedFilesSelection()
  updateSaveButtonState()
})

elements.changedFilesOutput.addEventListener('click', async (event) => {
  const diffButton = event.target.closest('.show-diff-button')
  const moreButton = event.target.closest('.diff-more-button')
  if (diffButton || moreButton) {
    const projectPath = readProjectPath()
    const container = (diffButton ?? moreButton).closest('li')?.querySelector('[data-diff-container]')
    const path = container?.dataset.diffContainer
    if (!projectPath || !path) {
      return
    }
    if (diffButton && state.openDiffs.has(path)) {
      state.openDiffs.delete(path)
      state.openDiffLines.delete(path)
      container.hidden = true
      diffButton.textContent = 'Show changes'
      diffButton.setAttribute('aria-expanded', 'false')
      return
    }
    if (diffButton) {
      state.openDiffsProject = projectPath
      state.openDiffs.set(path, '')
      diffButton.textContent = 'Hide changes'
      diffButton.setAttribute('aria-expanded', 'true')
    }
    if (moreButton) {
      state.openDiffLines.set(path, DIFF_MAX_LINES)
    }
    const html = await loadDiffInto(container, { projectPath, path, against: 'HEAD', ...(moreButton ? { maxLines: DIFF_MAX_LINES } : {}) })
    if (state.openDiffs.has(path) && readProjectPath() === projectPath) {
      state.openDiffs.set(path, html) // not if the user hid it, or switched project, while it loaded
    }
    return
  }

  const button = event.target.closest('.discard-file-button')
  if (!button) {
    return
  }

  const projectPath = readProjectPath()
  const filePath = button.dataset.discardPath
  if (!projectPath || !filePath) {
    return
  }

  const confirmed = window.confirm(
    `Throw away your changes to "${filePath}" and return it to the last save point?\n\n` +
    'This cannot be undone.'
  )
  if (!confirmed) {
    return
  }

  await runWorkflowCommand('discardChanges', { projectPath, paths: [filePath] }, button)
})

elements.changedFilesOutput.addEventListener('input', (event) => {
  const checkbox = event.target.closest('[data-changed-path]')
  if (!checkbox) {
    return
  }

  const relativePath = checkbox.getAttribute('data-changed-path')
  if (!relativePath) {
    return
  }

  if (checkbox.checked) {
    state.selectedChangedPaths.add(relativePath)
  } else {
    state.selectedChangedPaths.delete(relativePath)
  }

  state.hasExplicitChangedSelection = true
  syncChangedFileChecks()
  updateSaveButtonState()
})

elements.message.addEventListener('input', () => {
  updateSaveButtonState()
})

// Only when the Save button is on screen and no dialog covers it; click() does nothing on a disabled button.
document.addEventListener('keydown', (event) => {
  if (!isSaveShortcut(event)) return
  event.preventDefault()
  if (elements.saveProjectButton.offsetParent && !document.querySelector('.global-busy-overlay:not([hidden])')) elements.saveProjectButton.click()
})

elements.checkEnvButton.addEventListener('click', async () => {
  setButtonBusy(elements.checkEnvButton, true)
  try {
    const diagnostics = await api.checkEnvironment()
    showSetupBadge(diagnostics.report)
    elements.environmentOutput.hidden = false
    elements.environmentOutput.innerHTML = renderEnvironment(diagnostics)
  } catch (error) {
    elements.environmentOutput.hidden = false
    elements.environmentOutput.innerHTML = renderEnvironmentError(error)
  } finally {
    setButtonBusy(elements.checkEnvButton, false)
  }
})

elements.commandOutput.addEventListener('click', (event) => {
  if (event.target.closest('[data-open-setup]')) {
    elements.openSettingsButton.click()
  }
})

// Red number on Setup when a basic tool is missing. Best-effort: a failed check shows nothing.
// The titles of the folded Setup groups say how things stand.
function renderSetupGroups() {
  const groups = setupGroups(setupFacts)
  elements.setupYouState.textContent = groups.you.state
  elements.setupToolsState.textContent = groups.tools.state
  renderStartNotice()
  return groups
}

// The calm line on the start page and under the project line. A button press is the only thing that acts.
function renderStartNotice() {
  const notice = startNotice({
    toolsMissing: setupFacts.toolsMissing,
    validatorReady: setupFacts.validatorReady,
    projectIsBidsOrPrism: Boolean(state.rootProjectPath && (state.rootProjectIsBids || state.rootProjectPrism)),
    identityComplete: setupFacts.identity?.complete
  })
  state.startNoticeAction = notice?.action ?? null
  elements.startNotice.hidden = !notice
  if (!notice) return
  elements.startNoticeText.textContent = notice.text
  const busy = notice.action === 'install-validator' && state.installingValidator
  elements.startNoticeButton.disabled = busy
  elements.startNoticeButton.textContent = busy ? 'Installing…' : notice.button
}

elements.startNoticeButton.addEventListener('click', () => {
  if (state.startNoticeAction === 'open-setup-tools') {
    elements.openSettingsButton.click()
    elements.setupTools.open = true
  } else if (state.startNoticeAction === 'install-validator') {
    elements.openSettingsButton.click()
    elements.setupTools.open = true
    elements.prismEnvInstall.click()
  }
})

function showSetupBadge(report) {
  const { count, label } = setupBadge(report)
  setupFacts.toolsMissing = count
  renderSetupGroups()
  elements.setupBadge.hidden = count === 0
  elements.setupBadge.textContent = String(count)
  elements.openSettingsButton.setAttribute('aria-label', label)
}

async function refreshPrismEnvStatus() {
  const status = await api.getManagedEnvStatus()
  setupFacts.validatorReady = Boolean(status.ready)
  renderSetupGroups()
  elements.prismEnvStatus.textContent = status.ready ? `Ready (${status.validatorVersion})` : 'Not installed.'
  elements.prismEnvInstall.hidden = status.ready
}

async function installValidator() {
  if (state.installingValidator) return // one install at a time, whichever button was pressed
  const runId = `prism-env-${Date.now()}`
  let installed = false
  try {
    state.installingValidator = true // inside the try: whatever throws, finally frees the guard
    renderStartNotice()
    elements.prismEnvInstall.hidden = true
    elements.prismEnvCancel.hidden = false
    elements.prismEnvCancel.onclick = () => api.cancelCommand(runId)
    elements.prismEnvStatus.textContent = 'Installing…'
    const result = await api.ensureManagedEnv(runId)
    elements.prismEnvTechnical.hidden = !result.technical
    elements.prismEnvTechnicalText.textContent = result.technical ?? ''
    if (result.ready) {
      installed = true
      await refreshPrismEnvStatus()
    } else {
      elements.prismEnvStatus.textContent = result.message
    }
  } catch (error) {
    elements.prismEnvStatus.textContent = String(error?.message ?? error)
  } finally {
    elements.prismEnvCancel.hidden = true
    elements.prismEnvInstall.hidden = installed
    state.installingValidator = false
    renderStartNotice()
  }
}
elements.prismEnvInstall.addEventListener('click', installValidator)

elements.environmentOutput.addEventListener('click', (event) => {
  const closeButton = event.target.closest('[data-close-environment-output]')
  if (!closeButton) {
    return
  }

  elements.environmentOutput.hidden = true
  elements.environmentOutput.innerHTML = ''
})

elements.detectProjectButton.addEventListener('click', async () => {
  const projectPath = elements.projectPath.value.trim()
  if (!projectPath) {
    elements.classificationOutput.hidden = false
    elements.classificationOutput.textContent = 'Please choose a project folder first.'
    setLastActionState('Choose a project folder first.', 'error')
    return
  }

  setButtonBusy(elements.detectProjectButton, true)
  try {
    const nestResult = await detectAndMaybeNestBids(projectPath, elements.detectProjectButton)
    if (nestResult) {
      elements.classificationOutput.innerHTML += renderBidsNestSummary(nestResult)
    }
  } finally {
    setButtonBusy(elements.detectProjectButton, false)
  }
})

// Wires a row of `.onboarding-tile` buttons to their target panels: clicking
// a tile shows only its panel and hides the others, and clicking the already
// -open tile again closes it, returning to just the tile row. Shared between
// the landing-page picker (Open/Create Project) and the running-project nav
// (Save/Sync/Files/...) so both stay on one interaction model.
function wireTileGroup(tiles, datasetKey, { required = false } = {}) {
  function select(targetId) {
    const anySelected = tiles.some((tile) => tile.dataset[datasetKey] === targetId)
    for (const tile of tiles) {
      const isSelected = tile.dataset[datasetKey] === targetId
      tile.setAttribute('aria-selected', String(isSelected))
      tile.tabIndex = isSelected || !anySelected ? 0 : -1
      const panel = document.getElementById(tile.dataset[datasetKey])
      if (panel) {
        panel.hidden = !isSelected
      }
    }
  }

  for (const tile of tiles) {
    tile.addEventListener('click', () => {
      if (tile.hidden) {
        return
      }
      const alreadySelected = tile.getAttribute('aria-selected') === 'true'
      if (alreadySelected && required) {
        return
      }
      select(alreadySelected ? null : tile.dataset[datasetKey])
    })
    tile.addEventListener('keydown', (event) => {
      const index = nextTabIndex(tiles.indexOf(tile), event.key, tiles.map((candidate) => candidate.hidden))
      if (index === -1) {
        return
      }
      event.preventDefault()
      tiles[index].focus()
      tiles[index].click()
    })
  }

  return select
}


// The Save tab: merge banner, unsent saves, Save card.
function showHome({ focus = false } = {}) {
  selectProjectTile(DEFAULT_TOOL)
  if (focus) {
    elements.projectNavTiles[0].focus()
  }
}

// The dot on the Save tab, drawn from the same renders as the merge banner and the unsent-saves row, so it shows from every tab.
function updateSaveTabMarker() {
  const marker = saveTabMarker(state.saveTabNeeds)
  elements.saveTabMarker.hidden = !marker?.show
  elements.saveTabMarkerText.textContent = marker?.label ?? ''
  elements.saveTabMarker.title = marker?.label ?? ''
}

function showTab(target) {
  selectProjectTile(target)
  elements.projectNavTiles.find((tile) => tile.dataset.navTarget === target)?.focus()
}

// Validation messages go to #command-output too, so a collapsed details must open when anything is written.
new MutationObserver(() => {
  elements.lastActionDetails.open = true
}).observe(elements.commandOutput, { childList: true, characterData: true, subtree: true })

// A pasted OpenNeuro web page address cannot be cloned. Suggest the repository address; the user decides.
let suggestedRemoteAddress = null
elements.getRemoteSourceUrl.addEventListener('input', () => {
  suggestedRemoteAddress = openNeuroRepoAddress(elements.getRemoteSourceUrl.value)
  elements.getRemoteUrlSuggestion.hidden = !suggestedRemoteAddress
  elements.getRemoteUrlSuggestionText.textContent = suggestedRemoteAddress
    ? `That is the OpenNeuro web page. The repository address is ${suggestedRemoteAddress}.`
    : ''
})
elements.getRemoteUrlUse.addEventListener('click', () => {
  if (!suggestedRemoteAddress) return
  elements.getRemoteSourceUrl.value = suggestedRemoteAddress
  elements.getRemoteSourceUrl.dispatchEvent(new Event('input'))
})

function updateGetRemoteMode() {
  const isUrl = elements.getRemoteModeUrlRadio.checked
  elements.getRemoteUrlPanel.hidden = !isUrl
  elements.getRemoteNetworkPanel.hidden = isUrl
}

elements.getRemoteModeUrlRadio.addEventListener('change', updateGetRemoteMode)
elements.getRemoteModeNetworkRadio.addEventListener('change', updateGetRemoteMode)

// PRISM requires authors and keywords: asked for only when a PRISM study is chosen, the author filled in from the name
// already set up for saves.
function updateCreateKindFields() {
  const prism = document.getElementById('create-kind-prism').checked
  elements.createPrismDetails.hidden = !prism
  if (prism && !elements.createPrismAuthors.value) elements.createPrismAuthors.value = state.gitIdentity?.name ?? ''
}
for (const radio of document.querySelectorAll('input[name="create-project-kind"]')) radio.addEventListener('change', updateCreateKindFields)

function updateCreateProjectSourceMode() {
  const mode = createMode()
  elements.createRemoteSourcePanel.hidden = mode !== 'remote'
  elements.createProjectNameRow.hidden = mode === 'existing'
  elements.createProjectKindRow.hidden = mode !== 'new'
  elements.createProjectPathLabel.textContent = mode === 'existing' ? 'Study folder' : 'Location'
  elements.createProjectButton.textContent = mode === 'existing' ? 'Set Up This Folder' : 'Create Project'
  elements.createProjectPath.placeholder = mode === 'existing' ? '/path/to/my-study' : '/path/to/parent-folder'
  elements.createProjectPathHint.textContent = {
    new: 'A new, empty folder with this name is made inside the location.',
    existing: 'The folder is set up where it is. Your files are not moved, and nothing of yours is saved until you press Save.',
    remote: 'The dataset is copied into a new folder with this name inside the location.'
  }[mode]
  void onCreateProjectTargetChanged()
}

elements.createSourceNewRadio.addEventListener('change', updateCreateProjectSourceMode)
elements.createSourceExistingRadio.addEventListener('change', updateCreateProjectSourceMode)
elements.createSourceRemoteRadio.addEventListener('change', updateCreateProjectSourceMode)

elements.openSettingsButton.addEventListener('click', () => {
  elements.settingsCard.hidden = false
  renderSourceAcceptsSetting()
  renderRemoteSettings()
  const project = state.rootProjectPath
  elements.setupProjectState.textContent = project ? project.split(/[\\/]/).filter(Boolean).pop() : 'No project open'
  // Groups stay as the person left them; one that needs something opens by itself.
  void Promise.allSettled([refreshGitIdentity(), refreshPrismEnvStatus()]).then(() => {
    const groups = renderSetupGroups()
    if (groups.you.needs) elements.setupYou.open = true
    if (groups.tools.needs) elements.setupTools.open = true
  })
})

async function refreshGitIdentity() {
  state.gitIdentity = await api.getGitIdentity()
  const { available, name, email, complete } = state.gitIdentity
  setupFacts.identity = available ? state.gitIdentity : undefined
  renderSetupGroups()
  elements.identitySummary.textContent = !available
    ? 'Git was not found - see Tools on this computer below.'
    : complete
      ? `${name} <${email}>`
      : 'Not set - Save is blocked until you set it.'
  elements.identityOpenButton.textContent = complete ? 'Change…' : 'Set…'
  updateSaveButtonState()
}

const identityFocus = trapFocus(elements.identityOverlay)

function openIdentityDialog() {
  if (!elements.identityOverlay.hidden) {
    return
  }
  elements.identityName.value = state.gitIdentity?.name ?? ''
  elements.identityEmail.value = state.gitIdentity?.email ?? ''
  elements.identityError.textContent = ''
  identityFocus.remember()
  elements.identityOverlay.hidden = false
  ;(elements.identityName.value ? elements.identityEmail : elements.identityName).focus()
}

function closeIdentityDialog() {
  elements.identityOverlay.hidden = true
  identityFocus.restore()
}

elements.identityOpenButton.addEventListener('click', openIdentityDialog)
elements.identityLaterButton.addEventListener('click', closeIdentityDialog)
elements.identityOverlay.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    closeIdentityDialog()
  }
})
elements.identityForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  const result = await api.setGitIdentity({ name: elements.identityName.value, email: elements.identityEmail.value })
  if (!result.ok) {
    elements.identityError.textContent = result.error
    return
  }
  closeIdentityDialog()
  await refreshGitIdentity()
})

function updateRunGating() {
  const gating = computeRunGating({
    command: elements.runCommand.value,
    message: elements.runMessage.value,
    clean: state.workingTreeSnapshot?.clean,
    busy: state.pendingCommands.has('run') || state.switching || Boolean(state.pendingView)
  })
  elements.runSubmit.disabled = gating.disabled
  elements.runHint.textContent = gating.hint
}

function resetRunForm() {
  elements.runForm.reset()
  elements.runMessage.dataset.edited = ''
  updateRunGating()
}

// A command typed for one project must never be shown, or run, for another.
function syncRunForm() {
  const projectPath = elements.commandProjectPath.value
  if (state.runFormProject && state.runFormProject !== projectPath) {
    state.runFormProject = ''
    resetRunForm()
  }
}

elements.runForm.addEventListener('input', (event) => {
  state.runFormProject = elements.commandProjectPath.value
  // Until the person edits the message themselves, it follows the command.
  if (event.target === elements.runCommand && elements.runMessage.dataset.edited !== 'true') {
    elements.runMessage.value = defaultRunMessage(elements.runCommand.value)
  }
  if (event.target === elements.runMessage) {
    elements.runMessage.dataset.edited = 'true'
  }
  updateRunGating()
})
elements.runForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  syncRunForm()
  const projectPath = readProjectPath()
  if (!projectPath || elements.runSubmit.disabled) {
    return
  }
  const request = {
    projectPath,
    message: elements.runMessage.value.trim(),
    command: elements.runCommand.value.trim(),
    inputs: linesOf(elements.runInputs.value),
    outputs: linesOf(elements.runOutputs.value)
  }
  if (!(await viewStillHolds(projectPath))) {
    elements.runHint.textContent = elements.commandOutput.textContent // the form stays, with what was typed
    return
  }
  const running = runWorkflowCommand('run', request, elements.runSubmit, 'Running…')
  elements.runningCommands.scrollIntoView({ block: 'nearest' }) // progress and Cancel sit above the tools
  const result = await running
  if (result?.ok) {
    resetRunForm()
    await refreshTimeMachineHistory(projectPath)
  }
})
api.getCapabilities().then((capabilities) => {
  state.canRun = Boolean(capabilities.run)
  updateRunTile()
})

// Update notices: text only (textContent), errors leave the strip hidden.
async function refreshUpdateNotice() {
  try {
    const updateStatus = await api.getUpdateStatus()
    const { lines, refreshEnv } = describeUpdates(updateStatus)
    if (refreshEnv) refreshPrismEnvStatus().catch(() => {})
    const shown = lines.filter((line) => !line.setupOnly)
    elements.updateNotice.replaceChildren(
      ...shown.map((line) => {
        const row = document.createElement('div')
        row.className = 'update-row'
        const text = document.createElement('span')
        text.textContent = line.text
        row.append(text)
        if (line.skip) {
          const button = document.createElement('button')
          button.type = 'button'
          button.className = 'button button-ghost button-inline'
          button.textContent = 'Skip this version'
          button.addEventListener('click', async () => {
            try {
              await api.skipUpdateNotice(line.skip)
            } catch {}
            refreshUpdateNotice()
          })
          row.append(button)
        }
        return row
      })
    )
    elements.updateNotice.hidden = shown.length === 0
    const validatorLine = lines.find((line) => !line.skip)
    elements.prismUpdateStatus.hidden = !validatorLine
    elements.prismUpdateStatus.textContent = validatorLine?.text ?? ''
  } catch {
    elements.updateNotice.hidden = true
  }
}
refreshUpdateNotice()
api.onUpdatesChanged(refreshUpdateNotice)

elements.closeSettingsButton.addEventListener('click', () => {
  elements.settingsCard.hidden = true
})

elements.createProjectButton.addEventListener('click', async () => {
  const { path: targetPath, error } = createTargetPath()

  if (error) {
    elements.createProjectOutput.hidden = false
    elements.createProjectOutput.textContent = error
    setLastActionState(error, 'error')
    return
  }

  await checkCreateProjectBidsCandidate(targetPath)
  const problem = existingFolderProblem(state.createProjectBidsCandidate, { mode: createMode() })
  if (problem) {
    elements.createProjectOutput.hidden = false
    elements.createProjectOutput.textContent = problem
    setLastActionState(problem, 'error')
    return
  }

  if (createMode() === 'remote') {
    await runCreateFromRemote(targetPath)
  } else if (createMode() === 'existing') {
    await runUseExistingFolder(targetPath)
  } else {
    await runCreateNewProject(targetPath)
  }
})

async function runCreateCommand(request) {
  // Skips its own background refresh: opening the project right after is a fuller, awaited one.
  const result = await runWorkflowCommand('createProject', request, elements.createProjectButton, undefined, { skipBackgroundRefresh: true })
  if (result) {
    elements.createProjectOutput.hidden = false
    elements.createProjectOutput.innerHTML = renderCommandResult(result)
  }
  return Boolean(result?.ok)
}

async function openCreated(targetPath) {
  elements.projectPath.value = targetPath
  await detectProjectType(targetPath)
  noteNotOpened(targetPath)
}

async function runCreateNewProject(targetPath) {
  const kind = document.querySelector('input[name="create-project-kind"]:checked')?.value ?? 'plain'
  if (!(await runCreateCommand(kind !== 'plain' ? { targetPath, procedure: BIDS_PROCEDURE } : { targetPath }))) return
  // Without the markers nothing could recognise the empty project as BIDS or PRISM afterwards. PRISM is BIDS too.
  let failure = ''
  try {
    const asked = kind === 'prism'
      ? { authors: elements.createPrismAuthors.value.split(';'), keywords: elements.createPrismKeywords.value.split(',') }
      : undefined
    if (kind !== 'plain') await api.ensureBidsMarker(targetPath, asked)
    if (kind === 'prism') await api.ensurePrismMarker(targetPath)
  } catch (error) {
    failure = markerFailedNote(kind, error)
  }
  await openCreated(targetPath)
  if (failure) {
    elements.createProjectOutput.hidden = false
    elements.createProjectOutput.insertAdjacentText('beforeend', ` ${failure}`)
    setLastActionState(failure, 'error')
  }
}

// The study folder the person already has becomes a project where it is. Nothing of theirs is saved: they press Save.
async function runUseExistingFolder(targetPath) {
  // Read before anything runs: only a tick offered for this very folder makes it BIDS.
  const saysBids = asksIfBids(state.createProjectBidsCandidate) && state.bidsChoicePath === targetPath && elements.createProjectFoundBids.checked
  if (!(await runCreateCommand({ targetPath, procedure: BIDS_PROCEDURE, force: true }))) return
  let unmarked = ''
  if (saysBids) await api.ensureBidsMarker(targetPath).catch(() => { unmarked = ' It could not be marked as a BIDS study: add dataset_description.json yourself.' })
  await openCreated(targetPath)
  if (state.rootProjectPath === targetPath) {
    elements.createProjectOutput.insertAdjacentText('beforeend', ` This folder is now a project. Nothing of yours is saved yet: look over the list of changes, then press Save.${unmarked}`)
    setLastActionState('Project set up. Press Save when you are ready.', 'success')
  }
}

// Made but not opened (not trusted, say): the project open before stays, so say where the new one is.
function noteNotOpened(targetPath) {
  if (state.rootProjectPath === targetPath) return
  elements.createProjectOutput.hidden = false
  elements.createProjectOutput.insertAdjacentText('beforeend', ' It was created but not opened: open it under Open Project.')
}

// Replaces the old standalone Get from Remote action: clones exactly as
// before (unchanged cloneInstall args/behavior). What was downloaded keeps its layout: nested stays nested, flat stays
// flat.
async function runCreateFromRemote(targetPath) {
  const isUrl = elements.getRemoteModeUrlRadio.checked
  const source = isUrl
    ? elements.getRemoteSourceUrl.value.trim()
    : elements.getRemoteSourceNetwork.value.trim()

  if (!source) {
    elements.createProjectOutput.hidden = false
    elements.createProjectOutput.textContent = 'Provide a remote source first.'
    setLastActionState('Add a remote source first.', 'error')
    return
  }

  // detectProjectType below already provides an equivalent, awaited refresh.
  const cloneResult = await runWorkflowCommand(
    'cloneInstall',
    { source, targetPath },
    elements.createProjectButton,
    undefined,
    { skipBackgroundRefresh: true }
  )
  if (cloneResult) {
    elements.createProjectOutput.hidden = false
    elements.createProjectOutput.innerHTML = renderCommandResult(cloneResult)
  }
  if (!cloneResult?.ok) {
    return
  }

  elements.projectPath.value = targetPath
  await detectProjectType(targetPath)
  noteNotOpened(targetPath)
}

// Full-app modal overlay shown for the duration of a multi-step automated
// git sequence (BIDS nesting): communicates real progress instead of just a
// changing busy-button label, and its full-viewport pointer-events block
// doubles as a guard against a stray user action (Save, Update, ...)
// racing the sequence's own git operations for .git/index.lock.
function showGlobalBusyOverlay(text) {
  state.sequenceStopRequested = false
  if (elements.globalBusyOverlay.hidden) state.blurOpener = document.activeElement
  state.blurOwner = null
  elements.globalBusyOverlay.hidden = false
  elements.appShell.inert = true // the keyboard must not reach what the blur covers
  elements.globalBusyText.textContent = text
  elements.globalBusyBarFill.style.width = '0%'
  syncBusyStop()
}

function updateGlobalBusyOverlay(text, current, total) {
  elements.globalBusyText.textContent = text
  if (typeof current === 'number' && typeof total === 'number' && total > 0) {
    elements.globalBusyBarFill.style.width = `${Math.min(100, Math.round((current / total) * 100))}%`
  }
}

function hideGlobalBusyOverlay() {
  const shown = !elements.globalBusyOverlay.hidden
  state.sequenceStopRequested = false
  state.blurOwner = null
  elements.globalBusyOverlay.hidden = true
  elements.appShell.inert = false
  elements.globalBusyBarFill.style.width = '0%'
  if (shown && document.activeElement === document.body) state.blurOpener?.focus?.()
}

// What the window says while one of these takes longer than half a second. Downloads and Run & record are not here:
// the person can keep working, or watches their own output.
const BLUR_TEXT = {
  switchBranch: 'Switching…',
  save: 'Saving…',
  push: 'Sending…',
  update: 'Getting updates…',
  merge: 'Merging…',
  finishMerge: 'Finishing the merge…',
  abortMerge: 'Cancelling the merge…',
  nestSubdatasets: 'Setting up new folders…'
}

// Local steps that rewrite the folder: stopped halfway they leave it half changed, so the blur offers no Stop.
const NO_BLUR_STOP = new Set(['switchBranch', 'merge', 'finishMerge', 'abortMerge'])
// A blur without a Stop must still end, whatever hangs (git on a lost network drive): the window comes back.
const BLUR_GIVE_UP_MS = 30_000

// Blurs the window only if the step is still running after half a second. Returns done(), which takes back only this
// blur: one that is already there, or that a longer sequence took over, is left alone.
function blurWhileSlow(text) {
  return afterDelay(() => {
    if (!elements.globalBusyOverlay.hidden) return undefined
    showGlobalBusyOverlay(text)
    const mine = (state.blurOwner = {})
    syncBusyStop()
    const giveUp = setTimeout(() => {
      if (state.blurOwner === mine && !state.blurRunId) hideGlobalBusyOverlay()
    }, BLUR_GIVE_UP_MS)
    return () => {
      clearTimeout(giveUp)
      if (state.blurOwner === mine) hideGlobalBusyOverlay()
    }
  })
}

// Stop is offered only when there is something to stop: a sequence, or a run of the step the person waits for.
function syncBusyStop() {
  elements.globalBusyStop.hidden = Boolean(state.blurOwner) && !state.blurRunId
}

function setBlurRun(runId) {
  state.blurRunId = runId
  syncBusyStop()
}

function clearBlurRun(runId) {
  if (state.blurRunId !== runId) return
  state.blurRunId = null
  syncBusyStop()
}

// For a run outside runWorkflowCommand: while it lasts, Stop on the blur is its Stop.
async function whileBlurStops(runId, call) {
  setBlurRun(runId)
  try {
    return await call()
  } finally {
    clearBlurRun(runId)
  }
}

// The one shared nesting pipeline, used by Open Project, Create Project
// (new and adopted-existing-folder), and Create Project's "based on a
// remote dataset" path. Re-checks detection first since state.rootProjectIsBids
// needs to be fresh; self-limiting since findUnnestedBidsCandidates returns
// [] once everything is already nested, so calling this on every open/detect
// is a no-op in the common case.
async function detectAndMaybeNestBids(projectPath, button) {
  if (!(await detectProjectType(projectPath))) return null
  if (!state.rootProjectIsBids || !isBidsAutoNestEnabled()) {
    return null
  }

  const candidates = await api.findUnnestedBidsCandidates(projectPath, { onlyNew: true, at: 'open' }).catch(() => [])
  if (candidates.length === 0) {
    return null
  }

  showGlobalBusyOverlay(`Setting up BIDS structure — 0 of ${candidates.length} folder(s)…`)
  let nested
  try {
    nested = await nestBidsCandidates(projectPath, candidates, button, (current, total, label) => {
      updateGlobalBusyOverlay(
        current < total ? `Nesting ${label}…` : `Saving project setup…`,
        current,
        total
      )
    })
  } finally {
    hideGlobalBusyOverlay()
  }

  const { steps, succeeded, cancelled } = nested
  setLastActionState(`Nested ${succeeded.length} of ${candidates.length} BIDS folder(s) into subdatasets.`, 'success')
  if (cancelled) {
    setLastActionState('Stopped.', 'warning')
  }
  await detectProjectType(projectPath)
  await refreshDatasetList(projectPath)
  await refreshFileBrowser(projectPath)
  return { steps, succeeded, candidateCount: candidates.length }
}

// Nests a set of top-level BIDS-like folders into subdatasets: untrack from
// the parent first (a no-op if nothing was tracked there yet — the loose,
// never-committed case), create the subdataset with text2git, save its
// existing content into it, then save the parent to register it. One
// candidate failing doesn't abort the rest — one bad subject folder
// shouldn't block the other nine; any failure can be retried later via
// "Convert to subdataset" in the Files browser.
async function nestBidsCandidates(projectPath, candidatePaths, button, onProgress) {
  const steps = []
  const succeeded = []
  const total = candidatePaths.length

  onProgress?.(0, total, `${total} folder(s)`)
  try {
    // One batch call: untracks each folder, then nests four at a time with plain git/git-annex (about 3x faster than
    // DataLad, and several at once). One folder failing does not stop the rest.
    const batch = await runWorkflowCommand(
      'nestSubdatasets',
      { projectPath, relativePaths: candidatePaths, procedure: BIDS_PROCEDURE },
      button,
      `Nesting ${total} folder(s)…`,
      { skipBackgroundRefresh: true, progressTotal: total }
    )
    for (const subject of batch?.subjects ?? []) {
      steps.push({
        label: `Nest subdataset: ${subject.relativePath}`,
        result: {
          ok: subject.ok, commandName: 'nestSubdatasets', exitCode: subject.ok ? 0 : 1, stdout: '', stderr: subject.message,
          failed: !subject.ok, warnings: [],
          userError: subject.ok ? null : { code: 'NEST_FAILED', title: 'Could not nest this folder', message: subject.message, technicalDetails: '' }
        }
      })
    }
    if (!batch?.subjects) {
      steps.push({ label: 'Nest subdatasets', result: batch })
    }
    // The folders that did get nested still get linked to the project's download source (below), even after a Stop.
    for (const subject of batch?.subjects ?? []) {
      if (subject.ok) {
        // So the files this folder still lacks can be downloaded from the project's source later.
        await api.linkSubdatasetSource(projectPath, subject.relativePath).catch(() => {})
        succeeded.push(subject.relativePath)
      }
    }
    if (shouldStopSequence(batch)) {
      return { steps, succeeded, cancelled: true }
    }
  } catch (error) {
    // Truly unexpected errors: report them and still save what was nested.
    steps.push({ label: 'Nest subdatasets', result: { ok: false, userError: { message: String(error.message) } } })
  }
  onProgress?.(total, total, null)

  const rootSaveResult = await runWorkflowCommand(
    'save',
    { projectPath, message: 'Nest BIDS dataset structure' },
    button,
    'Saving parent project…',
    { skipBackgroundRefresh: true }
  )
  steps.push({ label: 'Save project setup', result: rootSaveResult })

  return { steps, succeeded }
}

function renderBidsNestSummary(nestResult) {
  const { steps, succeeded, candidateCount } = nestResult
  const failed = steps.filter((step) => !step.result?.ok)
  const summaryLine =
    `${succeeded.length} of ${candidateCount} folder(s) converted to subdatasets. ` +
    (failed.length > 0 ? 'Any that failed can be retried anytime via "Convert to subdataset" in the Files browser.' : '')

  const stepsHtml = steps
    .map((step) => {
      const statusMarker = step.result?.ok ? 'OK' : 'X'
      return (
        '<details>' +
        `<summary>${statusMarker} ${escapeHtml(step.label)}</summary>` +
        (step.result ? renderCommandResult(step.result) : '<p>This step did not run.</p>') +
        '</details>'
      )
    })
    .join('')

  return `<p>${escapeHtml(summaryLine)}</p>` + stepsHtml
}

elements.saveProjectButton.addEventListener('click', () => saveProject({ send: true })) // sends only when a server is connected
elements.saveLocalButton.addEventListener('click', () => saveProject({ send: false }))

async function saveProject({ send }) {
  const projectPath = readProjectPath()
  if (!projectPath) {
    return
  }

  const drawn = state.viewInfo
  const message = saveMessage(elements.message.value, elements.messageDetails.value)

  if (!message) {
    elements.commandOutput.textContent = 'Add a message before running Save.'
    setLastActionState('Add a message first.', 'error')
    updateSaveButtonState()
    return
  }

  // An earlier result must not be read as the result of this Save.
  elements.commandOutput.textContent = 'Save is running…'
  setLastActionState('Saving…', 'idle')
  setButtonBusy(elements.saveProjectButton, true, 'Looking for changes…')
  let overlay = false
  let prepNote = null
  const doneBlur = blurWhileSlow('Saving…') // the look for changes and the server folders can be slow too
  try {
    const latestStatus = await refreshWorkingTreeStatus(projectPath)
    if (!latestStatus) {
      return
    }
    // After the scan, whose own errors say more; before anything is committed.
    if (!(await viewStillHolds(projectPath, drawn))) return

    if (latestStatus.conflictCount > 0) {
      elements.commandOutput.textContent =
        'Save is blocked while conflicts are present. Resolve conflicts, then try again.'
      setLastActionState('Resolve conflicts before saving.', 'error')
      updateSaveButtonState()
      return
    }

    const gone = deletedNestedFolders(latestStatus.files)
    if (gone.length > 0 && !window.confirm(
      `You deleted ${gone.slice(0, 5).join(', ')}${gone.length > 5 ? ` and ${gone.length - 5} more` : ''}.\n\n` +
      'A folder like this keeps its history inside itself. Unless a server or backup already has it, it cannot be brought back.\n\nSave anyway?'
    )) {
      elements.commandOutput.textContent = 'Nothing was saved.'
      setLastActionState('Not saved.', 'idle')
      return
    }

    const selectedPaths = gatherSavePaths()
    // PRISM and BIDS projects are saved as a whole (the main process ignores the selection).
    const prismSavesEverything = Boolean(state.rootProjectPrism)
    if (latestStatus.totalChanged > 0 && selectedPaths.length === 0 && !prismSavesEverything) {
      elements.commandOutput.textContent =
        'Select at least one changed file before saving.'
      setLastActionState('Select files to save first.', 'error')
      return
    }

    // A subject folder that appeared since the last save is nested first, or it would stay an ordinary folder for good.
    if (state.rootProjectIsBids && isBidsAutoNestEnabled()) {
      const subjects = await api.findUnnestedBidsCandidates(projectPath, { onlyNew: true, at: 'save' })
      if (subjects.length > 0) {
        const label = `Setting up ${subjects.length} new folder${subjects.length === 1 ? '' : 's'}…`
        const nested = await runWorkflowCommand(
          'nestSubdatasets',
          { projectPath, relativePaths: subjects, procedure: BIDS_PROCEDURE },
          elements.saveProjectButton,
          label,
          { skipBackgroundRefresh: true }
        )
        if (!nested?.ok) return // the reason is shown; nothing is saved
      }
    }

    // The check can take a while: BIDS/PRISM data gets the blurred window with Stop, as the nesting does.
    const remoteName = send ? remoteNameForProject(state.projectHealthSnapshot, projectPath) ?? undefined : undefined
    if (remoteName) {
      prepNote = await prepareServerFolders(projectPath, remoteName, null) // the Save button keeps its own busy state
    }
    overlay = projectKind({ isBids: state.rootProjectIsBids, prism: state.rootProjectPrism }) !== 'flat'
    if (overlay) showGlobalBusyOverlay('Checking your data…')
    const saveResult = await runWorkflowCommand('save', {
      projectPath,
      message,
      paths: selectedPaths,
      ...(remoteName ? { sendAfter: true, remoteName } : {})
    }, elements.saveProjectButton, 'Looking for changes…') // the main process says when this step is over
    if (saveResult?.send) await finishSend(projectPath, remoteName, saveResult.send, prepNote, 'Saved, but not sent')
    if (saveResult?.ok) {
      elements.message.value = '' // the next save is a new one, with its own suggestion
      elements.messageDetails.value = ''
      // "Save completed." must not hide a save that left files behind (a gated save ignores the selection).
      if (!prismSavesEverything && selectedPaths.length > 0) {
        const afterSave = await state.statusLook // started after the commit: no second look needed
        const left = unsavedLeftovers(selectedPaths, afterSave?.files)
        if (left.length > 0) {
          const names = left.slice(0, 5).map((path) => `<code>${escapeHtml(path)}</code>`).join(', ')
          const more = left.length > 5 ? ` and ${left.length - 5} more` : ''
          elements.commandOutput.insertAdjacentHTML(
            'afterbegin',
            `<p class="hint-inline hint-inline-warning"><strong>Not everything was saved.</strong> ${left.length === 1 ? 'This file is' : 'These files are'} still unsaved: ${names}${more}. Check the technical details below.</p>`
          )
          setLastActionState(`Saved, but ${left.length} selected file${left.length === 1 ? ' is' : 's are'} still unsaved.`, 'warning')
        }
      }
    }
  } finally {
    // Stopped before anything ran: never leave "Saving…" standing.
    if (elements.lastActionState.textContent === 'Saving…') setLastActionState('Save did not run.', 'error')
    if (overlay) hideGlobalBusyOverlay()
    doneBlur()
    setButtonBusy(elements.saveProjectButton, false)
    updateSaveButtonState()
  }
}

elements.verifyDataButton.addEventListener('click', async () => {
  const projectPath = readProjectPath()
  if (!projectPath) {
    return
  }

  elements.verifyOutput.hidden = true // never leave the previous result up while a new check runs or fails
  const result = await runWorkflowCommand('verify', { projectPath }, elements.verifyDataButton)
  if (!result) {
    return
  }
  // fsck exits non-zero when it finds damage, so read the summary even for a "failed" result.
  const { checked, damaged } = summarizeFsck(result.stdout)
  if (damaged.length === 0 && !result.ok) {
    return // the check did not finish (already shown): claim nothing, even if some folders passed
  }
  elements.verifyOutput.innerHTML = damaged.length === 0
    ? `<p>${integrityHeadline(checked)}</p>`
    : `<p><strong>${damaged.length} of ${checked} file(s) are damaged.</strong> The damaged copies were set aside; ` +
      'use Get Data to fetch a good copy from your remote or backup.</p>' +
      `<ul>${damaged.map((f) => `<li><code>${escapeHtml(f)}</code></li>`).join('')}</ul>`
  elements.verifyOutput.hidden = false
  if (damaged.length > 0) {
    setLastActionState(`${damaged.length} damaged file(s) found.`, 'error')
  } else {
    setLastActionState(checked === 0 ? 'No large files to check.' : 'All data intact.', 'success')
  }
})

elements.updateProjectButton.addEventListener('click', async () => {
  const projectPath = readProjectPath()
  if (!projectPath) {
    return
  }

  if (state.workingTreeSnapshot?.mergeInProgress) {
    setLastActionState('Finish or cancel the current merge first.', 'error')
    return
  }
  await runWorkflowCommand('update', { projectPath }, elements.updateProjectButton)
})

elements.publishProjectButton.addEventListener('click', async () => {
  const projectPath = readProjectPath()
  if (!projectPath || !(await viewStillHolds(projectPath))) {
    return
  }

  const remoteName = remoteNameForProject(state.projectHealthSnapshot, projectPath) ?? undefined
  const doneBlur = blurWhileSlow('Sending…')
  try {
    const prepNote = remoteName ? await prepareServerFolders(projectPath, remoteName, elements.publishProjectButton) : null
    const result = await runWorkflowCommand('push', { projectPath, remoteName }, elements.publishProjectButton)
    await finishSend(projectPath, remoteName, result, prepNote)
  } finally {
    doneBlur()
  }
})

// Nested subjects get their own folder on the server first. Trouble here never blocks the send itself.
async function prepareServerFolders(projectPath, remoteName, button) {
  let prepNote = null
  setButtonBusy(button, true, 'Checking the server folders…')
  try {
    const prep = await api.prepareSubjectRemotes(projectPath, remoteName)
    const made = prep?.created?.length ?? 0
    const madeText = `Created ${made} subject ${made === 1 ? 'folder' : 'folders'} on the server.`
    const added = prep?.folders?.length ?? 0 // a backup folder rather than a server
    if (prep?.failed) {
      prepNote = { text: `Could not check the server folders for your subjects: ${prep.failed}`, tone: 'warning' }
    } else if (prep?.refused?.length > 0) {
      const [first, ...more] = prep.refused
      const who = more.length > 0 ? `${first.name}, and ${more.length} more` : first.name
      const failText = `Could not set up ${who}: ${first.reason}.`
      prepNote = { text: made > 0 ? `${madeText} ${failText}` : `${failText} Sending your saves carried on without it.`, tone: 'warning' }
    } else if (made > 0) {
      prepNote = { text: madeText, tone: 'success' }
    } else if (added > 0) {
      prepNote = { text: `Added ${added} ${added === 1 ? 'folder' : 'folders'} to the backup.`, tone: 'success' }
    }
  } catch {
    // The send goes ahead; the server folders can be set up on the next try.
  } finally {
    setButtonBusy(button, false)
  }
  return prepNote
}

// What follows a send, the same for Send my saves and for Save and send. A send that came with a save says so.
async function finishSend(projectPath, remoteName, result, prepNote, notSentPrefix) {
  if (notSentPrefix) {
    if (result?.cancelled) {
      setLastActionState('Saved; sending was stopped.', 'warning')
      return
    }
    if (!result?.ok) {
      setLastActionState(`${notSentPrefix}: ${result?.userError?.message ?? 'try Send my saves again.'}`, 'warning', result?.userError?.copyText)
      return
    }
    setLastActionState('Saved and sent.', 'success')
    void refreshProjectHealth(projectPath, { fresh: true })
  }
  // A failed send keeps its own error line; the server-folder note would hide it.
  if (prepNote && result?.ok === true) setLastActionState(prepNote.text, prepNote.tone)
  // Matters more than a success note; a note that says why a folder could not be set up says more.
  if (result?.notSent && prepNote?.tone !== 'warning') setLastActionState(notSentText(result.notSent, { hasAnalyses: hasAnalyses() }), 'warning')
  if (isSourceRefusal('push', result)) {
    // Learn from the refusal (wording only): a network problem or a stop never gets here.
    try {
      await api.setSourceAccepts(projectPath, 'no')
      await refreshProjectHealth(projectPath, { fresh: true })
      setLastActionState(REFUSED_PUBLISH_MESSAGE, 'warning')
    } catch {
      // The failure details are already shown; the answer can still be given from the question.
    }
  }
  if (result?.ok && remoteName) {
    // datalad push does not send tags; send the versions this person marked (an up-to-date push is a no-op).
    const tagNames = await api.listOwnTags(projectPath)
    if (tagNames.length > 0) {
      // Tracked like any run, so the running strip shows it and Stop can cancel it.
      const runId = createRunId()
      trackRun(runId, actionLabel('pushTags'))
      let tags
      try {
        tags = await whileBlurStops(runId, () => api.runCommand('pushTags', { projectPath, remoteName, tagNames }, runId))
      } finally {
        untrackRun(runId)
      }
      if (tags?.cancelled) {
        setLastActionState('Sent your saves; sending versions was stopped.', 'warning')
      } else if (!tags?.ok) {
        setLastActionState('Sent your saves, but versions could not be sent. Try Send my saves again.', 'warning')
      }
    }
  }
}

// Quick choice: the address is made from the dataset number only, and shown read-only so it cannot be changed.
function syncAddRemotePlace() {
  const place = state.addRemotePlace
  const datasetId = elements.addRemoteDatasetId.value.trim()
  const address = place ? placeAddress(place, datasetId) : null
  elements.addRemoteLocation.readOnly = Boolean(place)
  if (place) elements.addRemoteLocation.value = address ?? ''
  elements.addRemoteDatasetMessage.textContent = place && datasetId && !address
    ? 'A dataset number is "ds" and six digits, for example ds000001.'
    : ''
  const label = place && !elements.addRemoteAccessWrite.checked ? 'Connect' : 'Connect and send my saves'
  // While busy the button says "Working…"; the label it gets back afterwards must fit the choice made now.
  if (elements.addRemoteConnect.dataset.idleLabel) elements.addRemoteConnect.dataset.idleLabel = label
  else elements.addRemoteConnect.textContent = label
}

function setAddRemotePlace(place) {
  state.addRemotePlace = place
  elements.addRemotePlaceOpenNeuro.setAttribute('aria-pressed', String(place === 'openneuro'))
  elements.addRemotePlaceFields.hidden = !place
  elements.addRemoteBrowse.hidden = Boolean(place)
  if (place) {
    elements.addRemoteModeFolder.checked = false
    elements.addRemoteModeUrl.checked = false
    elements.addRemoteName.value = place
  } else {
    if (!elements.addRemoteModeUrl.checked) elements.addRemoteModeFolder.checked = true
    elements.addRemoteLocation.value = ''
    if (elements.addRemoteName.value === 'openneuro') elements.addRemoteName.value = 'backup'
  }
  syncAddRemotePlace()
}

elements.addRemotePlaceOpenNeuro.addEventListener('click', () => {
  setAddRemotePlace(state.addRemotePlace === 'openneuro' ? null : 'openneuro')
  if (state.addRemotePlace) elements.addRemoteDatasetId.focus()
})
elements.addRemoteDatasetId.addEventListener('input', syncAddRemotePlace)
for (const radio of document.querySelectorAll('input[name="add-remote-access"]')) radio.addEventListener('change', syncAddRemotePlace)
for (const radio of [elements.addRemoteModeFolder, elements.addRemoteModeUrl]) {
  radio.addEventListener('change', () => { if (state.addRemotePlace) setAddRemotePlace(null) })
}

elements.addRemoteBrowse.addEventListener('click', async () => {
  const picked = await api.pickDirectory({ title: 'Choose an empty folder for the copy' })
  if (picked) {
    elements.addRemoteLocation.value = picked
    elements.addRemoteModeFolder.checked = true
  }
})

// Only for the project the result belongs to: the person may have opened another one while the command ran.
function setSetupRemoteNote(text, projectPath) {
  const shown = noteIfCurrent(projectPath, readProjectPath(), text)
  if (shown !== null) elements.setupRemoteNote.textContent = shown
}

// The remote is only useful once Send my saves worked and the branch tracks it: otherwise remove it again, so
// the name is free for a retry (Disconnect is disabled while no upstream exists). false when that did not work: then
// no note may say that nothing was kept.
async function undoAddedRemote(projectPath, remoteName) {
  const result = await api.runCommand('disconnectRemote', { projectPath, remoteName }, createRunId()).catch(() => null)
  return result?.ok === true
}

async function connectAddRemote() {
  const projectPath = readProjectPath()
  const place = state.addRemotePlace
  // SECURITY: a quick choice rebuilds the address from the dataset number now, never from the field. Only an
  // explicit "read and write" sends anything; anything else (the default) never pushes.
  const location = place ? placeAddress(place, elements.addRemoteDatasetId.value.trim()) : elements.addRemoteLocation.value.trim()
  const readOnly = Boolean(place) && elements.addRemoteAccessWrite.checked !== true
  // A read-only remote only takes over when there is no place for saves yet. Read before anything runs; a snapshot
  // of another project (or none yet) counts as "has one": fail closed, nothing existing is touched.
  const keepUpstream = state.projectHealthSnapshot?.projectPath !== projectPath || state.projectHealthSnapshot.hasUpstream === true
  const remoteName = elements.addRemoteName.value.trim()
  if (!projectPath) {
    return
  }
  if (place && !location) {
    setSetupRemoteNote('Enter a dataset number such as ds000001 first.', projectPath)
    return
  }
  if (!location || !remoteName) {
    setLastActionState('Enter a location and a name first.', 'error')
    setSetupRemoteNote('Enter a location and a name first.', projectPath)
    return
  }

  setSetupRemoteNote('', projectPath)
  const notRemoved = `The remote ${remoteName} could not be removed again.`
  let leftOver = 'Nothing was connected.'
  try {
    if (!place && elements.addRemoteModeFolder.checked) {
      await api.prepareFolderRemote(projectPath, remoteName, location)
    }
    const added = await runWorkflowCommand('addRemote', { projectPath, remoteName, url: location }, elements.addRemoteConnect)
    if (!added?.ok) {
      setSetupRemoteNote('Could not connect to that location. Details are in the output on the Home view.', projectPath)
      return
    }
    if (readOnly) {
      if (keepUpstream) {
        const kept = `Connected to ${remoteName} for downloading. Your existing place for saves is unchanged.`
        setLastActionState(kept, 'success')
        setSetupRemoteNote(kept, projectPath)
        return
      }
      const fetched = await runWorkflowCommand('fetchRemote', { projectPath, remoteName }, elements.addRemoteConnect)
      if (!fetched?.ok) {
        const failed = (await undoAddedRemote(projectPath, remoteName)) ? `Could not download from ${remoteName}, so nothing was connected.` : `Could not download from ${remoteName}. ${notRemoved}`
        setSetupRemoteNote(`${failed} Details are in the output on the Home view.`, projectPath)
        return
      }
      try {
        await api.trackRemote(projectPath, remoteName, 'no')
      } catch (error) {
        if (!(await undoAddedRemote(projectPath, remoteName))) leftOver = notRemoved
        const why = String(error?.message ?? error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
        setLastActionState(`${why} ${leftOver}`, 'error')
        setSetupRemoteNote(`${why} ${leftOver}`, projectPath)
        return
      }
      const text = `Connected to ${remoteName}, only to download. You can now press Get updates; your saves stay on this computer.`
      setLastActionState(text, 'success')
      setSetupRemoteNote(text, projectPath)
      return
    }
    const prepNote = await prepareServerFolders(projectPath, remoteName, elements.addRemoteConnect)
    const pushed = await runWorkflowCommand('push', { projectPath, remoteName }, elements.addRemoteConnect)
    if (!pushed?.ok) {
      const failed = (await undoAddedRemote(projectPath, remoteName)) ? 'Sending your saves did not work, so the remote was not kept.' : `Sending your saves did not work. ${notRemoved}`
      setSetupRemoteNote(`${failed} Details are in the output on the Home view.`, projectPath)
      return
    }
    try {
      await api.trackRemote(projectPath, remoteName)
    } catch (error) {
      if (!(await undoAddedRemote(projectPath, remoteName))) leftOver = notRemoved
      throw error
    }
    // Never "sent" when folders were left out.
    const leftOut = prepNote?.tone === 'warning' ? prepNote.text : pushed.notSent ? notSentText(pushed.notSent, { hasAnalyses: hasAnalyses() }) : null
    const text = leftOut ? `Connected to ${remoteName}. ${leftOut}` : `Connected to ${remoteName} and sent your saves.`
    setLastActionState(text, leftOut ? 'warning' : 'success')
    setSetupRemoteNote(text, projectPath)
  } catch (error) {
    elements.commandOutput.textContent = String(error.message)
    setLastActionState('Add a Remote failed.', 'error')
    setSetupRemoteNote(`Add a Remote failed. ${leftOver}`, projectPath)
  } finally {
    await refreshProjectHealth(projectPath, { fresh: true })
  }
}
elements.addRemoteConnect.addEventListener('click', connectAddRemote)

elements.disconnectRemoteButton.addEventListener('click', async () => {
  const projectPath = readProjectPath()
  if (!projectPath) {
    return
  }

  const remoteName = remoteNameForProject(state.projectHealthSnapshot, projectPath)
  if (!remoteName) {
    setSetupRemoteNote('This project has no remote to disconnect.', projectPath)
    return
  }

  const confirmed = window.confirm(
    `Disconnect this project from "${remoteName}"?\n\n` +
      `Stops this project from sharing with ${remoteName}. Everything you saved here stays on this computer.\n` +
      `Get updates and Send my saves against ${remoteName} will no longer be available afterward.\n\n` +
      'Continue?'
  )
  if (!confirmed) {
    return
  }

  setSetupRemoteNote('', projectPath)
  const removed = await runWorkflowCommand('disconnectRemote', { projectPath, remoteName }, elements.disconnectRemoteButton)
  setSetupRemoteNote(removed?.ok ? `Disconnected from ${remoteName}.` : "Could not disconnect. See 'Details of last action' on the Home view.", projectPath)
  await refreshProjectHealth(projectPath, { fresh: true })
})

elements.refreshBranchesButton.addEventListener('click', async () => {
  const projectPath = readProjectPath()
  if (!projectPath) {
    return
  }

  await refreshBranchList(projectPath)
})

elements.switchBranchButton.addEventListener('click', () =>
  switchToBranch(elements.branchSelect.value.trim(), elements.switchBranchButton))

async function switchToBranch(branchName, button) {
  const projectPath = readProjectPath()
  if (!projectPath) {
    return
  }

  if (!branchName) {
    setBranchStatus('Select a branch before switching.', 'error')
    setLastActionState('Select a branch before switching.', 'error')
    return
  }

  const safeToProceed = await ensureBranchActionSafety(projectPath, 'switch branches')
  if (!safeToProceed) {
    return
  }

  const fromList = Boolean(button) && elements.analysisList.contains(button)
  const result = await runWorkflowCommand('switchBranch', { projectPath, branchName }, button)
  if (!result?.ok) {
    button?.focus() // a busy button loses the keyboard
    return
  }

  await refreshBranchList(projectPath)
  setBranchStatus(`Switched to ${displayName(branchName)}.`, 'success')
  // The list was rebuilt without this button: the keyboard stays on the same branch.
  const row = fromList ? elements.analysisList.querySelector(`li[data-branch="${CSS.escape(branchName)}"]`) : button
  row?.focus()
}

// A run the person can Stop, listed with the other running commands.
async function trackedRun(label, call) {
  const runId = createRunId()
  trackRun(runId, label)
  try {
    return await call(runId)
  } finally {
    untrackRun(runId)
  }
}

// These save something too. Same rule and dialog as Save.
async function identityMissingForAnalysis() {
  if (!shouldBlockForIdentity('save', state.gitIdentity)) return false
  await refreshGitIdentity()
  if (!shouldBlockForIdentity('save', state.gitIdentity)) return false
  setAnalysisStatus(identityMissingResult('save').userError.message)
  openIdentityDialog()
  return true
}

function setAnalysisStatus(message) {
  elements.analysisStatus.textContent = message
}

// Warnings in full: in the panel's status line and, one per line, under "Details of last action".
function reportAnalysis(headline, messages, tone) {
  setAnalysisStatus([headline, ...messages].join(' '))
  setLastActionState(headline, tone)
  elements.commandOutput.replaceChildren(...[headline, ...messages].map((line) => {
    const paragraph = document.createElement('p')
    paragraph.className = 'analysis-text'
    paragraph.textContent = line
    return paragraph
  }))
}

function renderAnalysisList() {
  const info = state.analysis
  elements.analysisList.replaceChildren(...branchRows(info, { dataset: isDatasetProject() }).map((row) => {
    const item = document.createElement('li')
    item.dataset.branch = row.name
    item.tabIndex = -1
    const name = document.createElement('span')
    name.className = 'analysis-name'
    name.textContent = row.label
    const what = document.createElement('span')
    what.className = 'hint-inline'
    what.textContent = row.what
    const mark = document.createElement('label')
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.checked = row.switchState === 'on' || (row.switchState === 'disabled' && info.analyses.includes(row.name))
    box.disabled = row.switchState === 'disabled'
    box.dataset.branch = row.name
    box.setAttribute('aria-label', `Analysis: ${row.label}`)
    mark.append(box, 'Analysis')
    item.append(name, what, mark)
    if (row.switchNote) {
      const note = document.createElement('span')
      note.className = 'hint-inline'
      note.textContent = row.switchNote
      item.append(note)
    }
    if (row.action) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'button button-ghost button-inline'
      button.textContent = row.action
      button.dataset.branch = row.name
      button.dataset.action = row.action
      button.setAttribute('aria-label', `${row.action} ${row.label}`)
      item.append(button)
    }
    return item
  }))
  applyAnalysisLock()
  proposeAnalysisName()
}

// A function, not a const: the first draw runs while this module is still loading.
function isDatasetProject() {
  return Boolean(state.rootProjectIsBids || state.rootProjectPrism)
}

// Never over a name somebody typed.
function proposeAnalysisName() {
  if (['', 'analysis/', 'derivatives'].includes(elements.newAnalysisName.value.trim())) {
    elements.newAnalysisName.value = proposedName(state.analysis, isDatasetProject())
  }
}

const hasAnalyses = () => (state.analysis?.analyses?.length ?? 0) > 0

// The two buttons, the colour of the window, the line at the top and the one by the Save button. Branch names are
// untrusted: text only.
function renderView(info) {
  state.viewInfo = info
  drawView()
}

// Run & record: not on BIDS or PRISM raw data. In derivatives, in an analysis, and in every other project it is there.
function updateRunTile() {
  const rawData = isDatasetProject() && state.view?.mode !== 'analysis' && !/[\\/]derivatives([\\/]|$)/i.test(state.rootProjectPath ?? '')
  elements.projectNavTileRun.hidden = !state.canRun || rawData
  if (elements.projectNavTileRun.hidden && elements.projectNavTileRun.getAttribute('aria-selected') === 'true') selectProjectTile(DEFAULT_TOOL)
}

function drawView() {
  const known = describeView(state.switching ? null : state.viewInfo, { dataset: isDatasetProject() })
  // There as soon as the window knows it is where the click asked to go; the file list may take longer.
  const want = state.pendingView
  if (want && known.show && known.mode === want.mode && (want.mode !== 'analysis' || known.chosen === want.chosen)) {
    state.pendingView = null
  }
  const view = state.pendingView ? { ...known, show: true, offer: false, ...state.pendingView } : known
  const listChanged = state.view?.mode !== view.mode
  state.view = view
  updateRunTile()
  const words = viewWords(isDatasetProject())
  elements.viewRawLabel.textContent = words.raw
  elements.viewAnalysisLabel.textContent = words.analysis
  elements.filesShowRawLabel.hidden = view.mode !== 'analysis' || !view.show
  if (listChanged && state.fileListing) renderCurrentFileBrowser()
  if (view.show) {
    document.body.dataset.view = view.mode
  } else {
    delete document.body.dataset.view
    elements.viewAnalysis.open = false
  }
  // Without an analysis (offer) the buttons are there too, only without a colour or a line at the top.
  elements.viewSwitch.hidden = !(view.show || view.offer)
  elements.viewBanner.hidden = !view.show
  elements.saveView.hidden = !view.show || !view.saveLabel // only a warning: the line at the top names the side
  elements.viewBanner.textContent = view.banner
  elements.saveView.textContent = view.saveLabel
  // On another branch of the raw data folder a click still goes somewhere, so it is not "here".
  elements.viewRaw.setAttribute('aria-current', String(Boolean(view.offer) || (view.mode === 'raw' && !view.rawGoes)))
  elements.viewAnalysisButton.setAttribute('aria-current', String(view.mode === 'analysis'))
  elements.viewAnalysisName.textContent = view.chosen ? displayName(view.chosen) : ''
  const entry = (label, data) => {
    const item = document.createElement('li')
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'button button-ghost'
    button.textContent = label
    Object.assign(button.dataset, data)
    if (data.branch && data.branch === view.chosen) button.setAttribute('aria-current', 'true')
    item.append(button)
    return item
  }
  // ponytail: an analysis folder lists what it knows; ones started later appear after going to Raw data.
  elements.viewAnalysisList.replaceChildren(
    ...view.choices.map((branch) => entry(displayName(branch), { branch })), entry('New analysis…', { new: '' }))
  if (view.choices.length === 0) {
    const hint = document.createElement('li')
    hint.className = 'hint-inline'
    hint.textContent = 'You can keep results apart from your data: an analysis gets its own folder, and your data stays as it was.'
    elements.viewAnalysisList.prepend(hint)
  }
}

function setSwitching(switching) {
  state.switching = switching
  document.body.toggleAttribute('data-opening', switching)
  drawView()
  updateSaveButtonState()
  if (!switching && !state.pendingView) clearWaitNotice() // a click that is still opening keeps its notice
}

// A "Wait:" notice is only true while the project opens; it must not outlive that.
function clearWaitNotice() {
  if (elements.lastActionState.textContent.startsWith('Wait:')) setLastActionState('', 'idle')
}

// Colour and words change with the click, before the other folder is there. Nothing is saved or sent meanwhile.
async function showingOpening(mode, what, chosen, task) {
  const before = state.pendingView
  state.pendingView = { mode, chosen, banner: `Opening ${what}…`, saveLabel: '', rawGoes: null }
  drawView()
  updateSaveButtonState()
  const doneBlur = blurWhileSlow(`Opening ${what}…`)
  state.endViewBlur = doneBlur // the opening inside calls it once Save is usable: the file list may take long
  try {
    return await task()
  } finally {
    doneBlur()
    state.pendingView = before
    drawView()
    updateSaveButtonState()
    clearWaitNotice()
  }
}

// Right before something is committed or sent: is the folder still what the window says? A branch switched outside
// the app may give no sign of its own. false: nothing is to be done, and the window is drawn again.
// drawn: what the window showed at the click; a redraw while something else was awaited must not count as seen.
async function viewStillHolds(projectPath, drawn = state.viewInfo) {
  if (state.pendingView) {
    setLastActionState('Wait: your project is still opening.', 'warning')
    return false
  }
  if (state.rootProjectClassification === 'unknown') return true // no repository: nothing to tell apart
  const claim = (info) => JSON.stringify([describeView(info).mode, info?.current ?? null])
  const info = await api.analysisInfo(projectPath).catch(() => null)
  if (readProjectPath() !== projectPath) return false // another project meanwhile
  if (claim(info ?? { failed: true }) === claim(drawn)) return true
  const message = 'Nothing was done: this folder is no longer what the window showed. Read the line at the top, then try again.'
  elements.commandOutput.textContent = message
  setLastActionState(message, 'warning')
  await refreshBranchList(projectPath)
  return false
}

// A branch switched outside the app must not leave the old claim on the screen.
// ponytail: asks git on every file change and window focus; compare HEAD first if Windows timing shows it.
async function recheckView() {
  const projectPath = state.rootProjectPath
  if (!projectPath || state.pendingCommands.size > 0) return
  const info = await api.analysisInfo(projectPath).catch(() => null)
  if (projectPath === state.rootProjectPath && JSON.stringify(info) !== JSON.stringify(state.analysis)) {
    await refreshBranchList(projectPath)
  }
}
window.addEventListener('focus', () => void recheckView())

// "Raw data" in an analysis folder: the main process says which folder that is. Returns it once it is open.
async function openRawFolder() {
  const projectPath = readProjectPath()
  if (!projectPath) return null
  try {
    const result = await api.openRawData(projectPath)
    if (!result.ok) {
      reportAnalysis('Could not open the raw data.', [result.reason], 'error')
      return null
    }
    if (readProjectPath() !== projectPath) return null // another project was opened meanwhile: stay there
    await openRecentProject(result.path)
    return state.rootProjectPath === result.path ? result.path : null
  } catch (error) {
    reportAnalysis('Could not open the raw data.', [friendlyIpcError(error)], 'error')
    return null
  }
}

// One change of view at a time: both buttons would otherwise open folders over each other.
let changingView = false
async function changeView(task) {
  if (changingView) return
  changingView = true
  elements.viewSwitch.setAttribute('aria-busy', 'true')
  elements.viewAnalysis.open = false
  try {
    await task()
  } finally {
    changingView = false
    elements.viewSwitch.removeAttribute('aria-busy')
  }
}

elements.viewRaw.addEventListener('click', () => changeView(async () => {
  const { rawGoes } = state.view
  const go = async () => {
    if (rawGoes === 'folder' && !(await openRawFolder())) return false
    if (rawGoes === 'switch') await switchToBranch(state.analysis.rawBranch, null)
    return true
  }
  if (rawGoes && !(await showingOpening('raw', isDatasetProject() ? 'the raw data' : 'the original', null, go))) return
  showHome()
  elements.viewRaw.focus()
}))

const nameNewAnalysis = () => {
  showTab('project-setup-zone')
  elements.newAnalysisName.focus()
}
// branch undefined: a new one.
const chooseAnalysis = (branch) => changeView(async () => {
  elements.viewAnalysisButton.focus()
  if (branch !== undefined && branch === state.view.chosen) return
  // Analyses are started and opened from the raw data folder.
  const fromRaw = async () => !state.analysis?.inAnalysisFolder || Boolean(await openRawFolder())
  if (branch === undefined) {
    if (await fromRaw()) nameNewAnalysis()
    return
  }
  await showingOpening('analysis', `${isDatasetProject() ? 'derivatives' : 'the analysis'}: ${displayName(branch)}`, branch, async () => {
    if (await fromRaw()) await openAnalysisBranch(branch, null)
  })
  elements.viewAnalysisButton.focus()
})

elements.viewAnalysisList.addEventListener('click', (event) => {
  const button = event.target.closest('button')
  if (button) void chooseAnalysis(button.dataset.branch)
})

// One click with exactly one analysis; otherwise the pull-down (with none it says what an analysis is).
elements.viewAnalysisButton.addEventListener('click', (event) => {
  const { mode, choices } = state.view
  if (mode === 'analysis' || choices.length !== 1) return
  event.preventDefault()
  void chooseAnalysis(choices[0])
})

elements.viewAnalysis.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return
  elements.viewAnalysis.open = false
  elements.viewAnalysisButton.focus()
})
elements.viewAnalysis.addEventListener('focusout', (event) => {
  if (!elements.viewAnalysis.contains(event.relatedTarget)) elements.viewAnalysis.open = false
})

// An analysis folder stays on its analysis. Also called after a busy button is switched on again.
function applyAnalysisLock() {
  const info = state.analysis
  const locked = Boolean(info?.inAnalysisFolder)
  elements.analysisFolderNote.hidden = !locked
  elements.getRawDataButton.hidden = !locked
  elements.newAnalysisName.disabled = locked
  elements.startAnalysisButton.disabled = locked || !info
  elements.createBranchButton.disabled = locked
  elements.newBranchNameInput.disabled = locked
  elements.branchSelect.disabled = locked
  elements.timeMachineBranchFromHereButton.disabled = locked
  elements.timeMachineBranchName.disabled = locked
  elements.timeMachineBranchFromHereButton.title = locked ? 'This folder is for one analysis and stays on it.' : ''
  if (locked) elements.switchBranchButton.disabled = true
}

// Opens the analysis in its own folder and makes that the current project.
async function openAnalysisBranch(branch, button) {
  const projectPath = readProjectPath()
  if (!projectPath) {
    return
  }
  const label = displayName(branch)
  setButtonBusy(button, true)
  await showingOpening('analysis', `the analysis: ${label}`, branch, async () => {
    try {
      setAnalysisStatus(`Opening ${label}…`)
      const result = await trackedRun(`Open analysis ${label}`, (runId) => whileBlurStops(runId, () => api.openAnalysis(projectPath, branch, runId)))
      if (result.cancelled) {
        setAnalysisStatus('Nothing was created. Choose Open to try again.')
        return
      }
      if (!result.ok) {
        reportAnalysis('Could not open the analysis.', [result.reason], 'error')
        return
      }
      if (readProjectPath() !== projectPath) {
        return // another project was opened meanwhile: stay there
      }
      await openRecentProject(result.path)
      setAnalysisStatus('')
      if (result.reason) {
        reportAnalysis('The analysis is open, but not everything is there.', [result.reason], 'warning')
      }
    } catch (error) {
      reportAnalysis('Could not open the analysis.', [friendlyIpcError(error)], 'error')
    } finally {
      setButtonBusy(button, false)
      applyAnalysisLock()
    }
  })
}

elements.startAnalysisButton.addEventListener('click', async () => {
  const projectPath = readProjectPath()
  const name = elements.newAnalysisName.value.trim()
  if (!projectPath) {
    return
  }
  const problem = newAnalysisProblem(name)
  if (problem) {
    setAnalysisStatus(problem)
    return
  }
  if (await identityMissingForAnalysis()) {
    return
  }
  setButtonBusy(elements.startAnalysisButton, true)
  const doneBlur = blurWhileSlow('Starting the analysis…')
  let result
  try {
    result = await api.startAnalysis(projectPath, name)
  } catch (error) {
    result = { ok: false, reason: friendlyIpcError(error) }
  } finally {
    doneBlur()
    setButtonBusy(elements.startAnalysisButton, false)
  }
  if (!result.ok) {
    reportAnalysis('The analysis was not started.', [result.reason], 'error')
    return
  }
  elements.newAnalysisName.value = 'analysis/'
  await refreshBranchList(projectPath)
  await openAnalysisBranch(result.branch, elements.startAnalysisButton)
})

elements.analysisList.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-action]')
  if (!button) {
    return
  }
  if (button.dataset.action === 'Open') {
    await openAnalysisBranch(button.dataset.branch, button)
  } else {
    await switchToBranch(button.dataset.branch, button)
  }
})

elements.analysisList.addEventListener('change', async (event) => {
  const box = event.target.closest('input[data-branch]')
  if (!box) {
    return
  }
  const projectPath = readProjectPath()
  if (!projectPath) {
    box.checked = !box.checked // nothing was changed, so the switch must not look as if
    return
  }
  const { branch } = box.dataset
  const on = box.checked
  if (!on && !window.confirm(markConfirmText(branch))) {
    box.checked = true
    return
  }
  if (await identityMissingForAnalysis()) {
    box.checked = !on
    return
  }
  box.disabled = true
  try {
    const result = await api.markAnalysis(projectPath, branch, on)
    if (result.ok) {
      setAnalysisStatus(markedText(on, result.folderExists))
    } else {
      reportAnalysis('The switch was not changed.', [result.reason], 'error')
    }
  } catch (error) {
    reportAnalysis('The switch was not changed.', [friendlyIpcError(error)], 'error')
  }
  await refreshBranchList(projectPath)
  // The list was rebuilt: the keyboard stays on the same switch.
  elements.analysisList.querySelector(`input[data-branch="${CSS.escape(branch)}"]`)?.focus()
})

elements.getRawDataButton.addEventListener('click', async () => {
  const projectPath = readProjectPath()
  if (!projectPath || await identityMissingForAnalysis()) {
    return
  }
  setButtonBusy(elements.getRawDataButton, true)
  try {
    setAnalysisStatus('Getting new raw data…')
    const result = await trackedRun('Get new raw data', (runId) => api.getNewRawData(projectPath, runId))
    const headline = result.conflicts
      ? 'New raw data: some files need a decision.'
      : result.ok ? 'New raw data is in this analysis.' : 'New raw data was not brought in completely.'
    const tone = result.ok && !result.conflicts && result.warnings.length === 0 ? 'success' : result.ok ? 'warning' : 'error'
    reportAnalysis(headline, result.warnings.map((warning) => warning.message), tone)
    await refreshBranchList(projectPath)
    await refreshWorkingTreeStatus(projectPath)
    await refreshFileBrowser(projectPath)
    void refreshLastCommitMeta(projectPath)
    void refreshProjectHealth(projectPath, { fresh: true })
    if (result.conflicts) {
      showHome({ focus: true }) // the banner lives on the Save tab
    }
  } catch (error) {
    reportAnalysis('New raw data was not brought in.', [friendlyIpcError(error)], 'error')
  } finally {
    setButtonBusy(elements.getRawDataButton, false)
  }
})

elements.mergeBranchButton.addEventListener('click', async () => {
  const projectPath = readProjectPath()
  if (!projectPath) {
    return
  }
  const branchName = elements.mergeBranchSelect.value.trim()
  const snapshot = await refreshWorkingTreeStatus(projectPath)
  if (!snapshot) {
    setBranchStatus('Could not read the project status. Try again.', 'error')
    setLastActionState('Could not read the project status. Try again.', 'error')
    return
  }
  const blocked = mergeBlockReason({ branchName, currentBranch: state.currentBranch, detachedHead: state.detachedHead, snapshot })
  if (blocked) {
    setBranchStatus(blocked, 'error')
    setLastActionState(blocked, 'error')
    return
  }
  const result = await runWorkflowCommand('merge', { projectPath, branchName }, elements.mergeBranchButton)
  if (!result?.ok) {
    return
  }
  if (result.conflicts) {
    setBranchStatus('Merge stopped: some files changed on both branches. Decide each one in the list above What changed.', 'error')
    setLastActionState('Merge stopped: decide each file in the Merge banner.', 'warning')
    showHome({ focus: true }) // the banner lives on the Save tab
  } else if (/already up to date/i.test(result.stdout ?? '')) {
    setBranchStatus(`Nothing to merge: this branch already has everything from ${branchName}.`, 'idle')
  } else {
    setBranchStatus(`Merged ${branchName} into ${state.currentBranch}.`, 'success')
  }
  await refreshBranchList(projectPath)
})

elements.mergeConflictList.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-side]')
  const projectPath = readProjectPath()
  if (!button || !projectPath) {
    return
  }
  button.disabled = true
  try {
    await api.resolveConflict(projectPath, button.dataset.path, button.dataset.side)
  } catch (error) {
    const message = friendlyIpcError(error)
    elements.commandOutput.textContent = message
    setLastActionState(message, 'error')
  } finally {
    await refreshWorkingTreeStatus(projectPath)
  }
})

elements.mergeFinishButton.addEventListener('click', async () => {
  const projectPath = readProjectPath()
  if (projectPath) {
    await runWorkflowCommand('finishMerge', { projectPath }, elements.mergeFinishButton)
  }
})

elements.mergeCancelButton.addEventListener('click', async () => {
  const projectPath = readProjectPath()
  if (!projectPath || !window.confirm('Cancel the merge? Everything goes back to how it was before you started.')) {
    return
  }
  await runWorkflowCommand('abortMerge', { projectPath }, elements.mergeCancelButton)
})

elements.createBranchButton.addEventListener('click', async () => {
  const projectPath = readProjectPath()
  if (!projectPath) {
    return
  }

  const branchName = elements.newBranchNameInput.value.trim()
  if (!branchName) {
    setBranchStatus('Enter a branch name before creating.', 'error')
    setLastActionState('Enter a branch name before creating.', 'error')
    return
  }

  const safeToProceed = await ensureBranchActionSafety(projectPath, 'create a branch')
  if (!safeToProceed) {
    return
  }

  const result = await runWorkflowCommand('createBranch', { projectPath, branchName }, elements.createBranchButton)
  if (!result?.ok) {
    return
  }

  elements.newBranchNameInput.value = ''
  setBranchStatus(`Created and switched to ${branchName}.`, 'success')
  await refreshBranchList(projectPath)
})

// Always refresh: a save made since the last visit must show up in the history.
async function loadTimeMachine() {
  const projectPath = readProjectPath()
  if (!projectPath) {
    return
  }
  await refreshTimeMachineHistory(projectPath)
}

elements.projectNavTiles
  .find((tile) => tile.dataset.navTarget === 'time-machine-zone')
  ?.addEventListener('click', loadTimeMachine)

elements.timeMachineLoadMoreButton.addEventListener('click', async () => {
  const projectPath = readProjectPath()
  if (!projectPath) {
    return
  }
  state.timeMachineLimit = state.timeMachineLimit + 50
  await refreshTimeMachineHistory(projectPath)
})

elements.timeMachineHistoryOutput.addEventListener('click', async (event) => {
  const item = event.target.closest('.tm-commit-item')
  if (!item) {
    return
  }
  const hash = item.dataset.hash
  if (!hash) {
    return
  }
  await loadTimeMachineDetail(hash)
})

elements.timeMachineHistoryOutput.addEventListener('keydown', async (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') {
    return
  }
  const item = event.target.closest('.tm-commit-item')
  if (!item) {
    return
  }
  event.preventDefault()
  const hash = item.dataset.hash
  if (!hash) {
    return
  }
  await loadTimeMachineDetail(hash)
})

const COMPARE_FILES_RENDER_LIMIT = 200

elements.timeMachineCompareButton.addEventListener('click', async () => {
  const projectPath = readProjectPath()
  const commitHash = state.timeMachineSelectedHash
  if (!projectPath || !commitHash) {
    return
  }
  elements.timeMachineCompareOutput.hidden = false
  elements.timeMachineCompareOutput.innerHTML = loadingPanelHtml('Comparing…')
  try {
    const changes = await api.listChangesSince(projectPath, commitHash)
    if (commitHash !== state.timeMachineSelectedHash) {
      return // another save was selected meanwhile
    }
    if (changes.length === 0) {
      elements.timeMachineCompareOutput.textContent = 'No differences since this save.'
      return
    }
    const shown = changes.slice(0, COMPARE_FILES_RENDER_LIMIT)
    const note = changes.length > shown.length ? `<p class="hint-inline">Showing the first ${shown.length} of ${changes.length} files.</p>` : ''
    elements.timeMachineCompareOutput.innerHTML =
      '<p class="hint-inline">Files that differ between this save and your files now:</p>' + note +
      `<ul class="changed-files-list">${shown
        .map(
          (change) =>
            '<li class="changed-file-item">' +
            `<span class="changed-file-path" title="${escapeHtml(change.path)}">${escapeHtml(change.path)}</span>` +
            `<span class="changed-file-actions">${renderGitStatusBadge(change.status)}` +
            `<button type="button" class="button button-ghost button-inline show-diff-button" data-diff-path="${escapeHtml(change.path)}" aria-label="Changes in ${escapeHtml(change.path)}" aria-expanded="false">Show changes</button></span>` +
            `<div class="file-diff" data-diff-container="${escapeHtml(change.path)}" hidden></div>` +
            '</li>'
        )
        .join('')}</ul>`
  } catch (error) {
    elements.timeMachineCompareOutput.textContent = friendlyIpcError(error)
  }
})

elements.timeMachineCompareOutput.addEventListener('click', async (event) => {
  const button = event.target.closest('.show-diff-button') ?? event.target.closest('.diff-more-button')
  const projectPath = readProjectPath()
  const commitHash = state.timeMachineSelectedHash
  const container = button?.closest('li')?.querySelector('[data-diff-container]')
  const path = container?.dataset.diffContainer
  if (!button || !projectPath || !commitHash || !path) {
    return
  }
  if (button.classList.contains('show-diff-button')) {
    const open = button.getAttribute('aria-expanded') === 'true'
    button.setAttribute('aria-expanded', String(!open))
    button.textContent = open ? 'Show changes' : 'Hide changes'
    if (open) {
      container.hidden = true
      return
    }
  }
  await loadDiffInto(container, {
    projectPath,
    path,
    against: commitHash,
    ...(button.classList.contains('diff-more-button') ? { maxLines: DIFF_MAX_LINES } : {})
  })
})

elements.timeMachineCloseDetailButton.addEventListener('click', () => {
  clearCompare()
  state.timeMachineSelectedHash = null
  state.timeMachineDetails = null
  elements.timeMachineDetail.hidden = true
  elements.timeMachineBranchName.value = ''
  elements.timeMachineActionOutput.hidden = true
  renderTimeMachineHistory()
})

elements.timeMachineBranchFromHereButton.addEventListener('click', async () => {
  const projectPath = readProjectPath()
  if (!projectPath) {
    return
  }

  const startPoint = state.timeMachineSelectedHash
  if (!startPoint) {
    elements.timeMachineActionOutput.textContent = 'Select a save point first.'
    elements.timeMachineActionOutput.hidden = false
    return
  }

  const branchName =
    elements.timeMachineBranchName.value.trim() || elements.timeMachineBranchName.placeholder

  if (!branchName) {
    elements.timeMachineActionOutput.textContent = 'Enter a branch name first.'
    elements.timeMachineActionOutput.hidden = false
    return
  }

  const safeToProceed = await ensureBranchActionSafety(projectPath, 'branch from a past save')
  if (!safeToProceed) {
    return
  }

  const result = await runWorkflowCommand(
    'createBranchAt',
    { projectPath, branchName, startPoint },
    elements.timeMachineBranchFromHereButton
  )

  if (result?.ok) {
    elements.timeMachineActionOutput.innerHTML =
      `<p>Created branch <strong>${escapeHtml(branchName)}</strong> at save ` +
      `<code>${escapeHtml(startPoint)}</code>. You are now on that branch.</p>`
    elements.timeMachineActionOutput.hidden = false
    elements.timeMachineBranchName.value = ''
    await refreshBranchList(projectPath)
  } else if (result) {
    elements.timeMachineActionOutput.textContent =
      result.userError?.message ?? 'Branch creation failed. Check the branch name and try again.'
    elements.timeMachineActionOutput.hidden = false
  }
})

elements.timeMachineMarkVersionButton.addEventListener('click', async () => {
  const projectPath = readProjectPath()
  if (!projectPath) {
    return
  }
  const out = elements.syncVersionOutput
  const tagName = elements.timeMachineVersionName.value.trim()
  if (!tagName) {
    out.textContent = 'Enter a version name first.'
    out.hidden = false
    return
  }
  // The save picked in History, else the latest one.
  const commitHash = state.timeMachineSelectedHash ?? (await api.getLastCommit(projectPath).catch(() => null))?.commitHash
  if (!commitHash) {
    out.textContent = 'There is no save to mark yet. Save your work first.'
    out.hidden = false
    return
  }

  const result = await runWorkflowCommand(
    'createTag',
    { projectPath, tagName, message: `Version ${tagName}`, commitHash },
    elements.timeMachineMarkVersionButton
  )
  if (result?.ok) {
    out.textContent = `Marked save ${commitHash} as version ${tagName}. Send my saves to share it.`
    elements.timeMachineVersionName.value = ''
    await refreshTimeMachineHistory(projectPath)
    renderTimeMachineDetail() // an open save now has its citation
    void refreshPublishFacts(projectPath)
  } else if (result) {
    out.textContent = result.userError?.message ?? 'The version could not be created.'
  }
  out.hidden = false
})

// "How was this file made?": the History view already shows a recorded command, so go to the file's last save there.
async function showFileOrigin(relativePath) {
  const projectPath = readProjectPath()
  if (!projectPath) {
    return
  }
  let hash
  try {
    hash = await api.getLastSaveOfFile(projectPath, relativePath)
  } catch {
    setLastActionState('Could not look up that file.', 'error')
    return
  }
  if (!hash) {
    setLastActionState('No save of this project contains that file. It may be new, or in a nested part.', 'warning')
    return
  }
  showTab('time-machine-zone')
  if (state.timeMachineProjectPath !== projectPath) {
    await refreshTimeMachineHistory(projectPath)
  }
  await loadTimeMachineDetail(hash, relativePath)
  elements.timeMachineDetail.scrollIntoView({ block: 'nearest' })
}

elements.filesOutput.addEventListener('click', async (event) => {
  const target = event.target.closest('[data-origin-path]')
  if (target) {
    await showFileOrigin(target.getAttribute('data-origin-path'))
  }
})

elements.timeMachineDetailOutput.addEventListener('click', async (event) => {
  const button = event.target.closest('.tm-restore-file-button')
  if (!button) {
    return
  }

  const projectPath = readProjectPath()
  const filePath = button.dataset.restorePath
  // "Undo this change" brings back the version from just before this save point; "Use this version" the one right after it.
  const undo = button.dataset.restoreFrom === 'before'
  const commitHash = undo ? state.timeMachineDetails?.parentHash : state.timeMachineSelectedHash
  if (!projectPath || !commitHash || !filePath) {
    return
  }

  // Nothing to restore when the file already is the version from this save point (an unreadable answer falls through to the normal flow).
  const current = await api.getFileDiff(projectPath, { path: filePath, against: commitHash, maxLines: 1 }).catch(() => null)
  if (current?.kind === 'unchanged') {
    elements.timeMachineActionOutput.innerHTML =
      `<p><strong>${escapeHtml(filePath)}</strong> is already the same as in this save point, so nothing was restored. ` +
      'To go back before a change, pick the save point before it.</p>'
    elements.timeMachineActionOutput.hidden = false
    button.disabled = true
    return
  }

  const confirmed = window.confirm(
    (undo ? `Undo this save point's change to "${filePath}"?\n\n` : `Restore "${filePath}" to its version from this save point?\n\n`) +
    'Your current version of this file will be replaced. Other files stay untouched.'
  )
  if (!confirmed) {
    return
  }

  const result = await runWorkflowCommand(
    'restoreFileFromCommit',
    { projectPath, commitHash, paths: [filePath] },
    button
  )

  if (result?.ok) {
    elements.timeMachineActionOutput.innerHTML =
      `<p>Restored <strong>${escapeHtml(filePath)}</strong> from save ` +
      `<code>${escapeHtml(commitHash)}</code>. Review the file, then use Save to keep it.</p>`
    elements.timeMachineActionOutput.hidden = false
    button.disabled = true
  } else if (result) {
    elements.timeMachineActionOutput.textContent =
      result.userError?.message ?? 'The file could not be restored from this save point.'
    elements.timeMachineActionOutput.hidden = false
  }
})

// execCommand, not navigator.clipboard: the app refuses every permission request, and this needs none.
elements.timeMachineDetailOutput.addEventListener('click', (event) => {
  const button = event.target.closest('.tm-copy-citation')
  if (!button) {
    return
  }
  window.getSelection().selectAllChildren(button.previousElementSibling)
  // Not copied: the line stays selected, so Ctrl+C works.
  button.textContent = document.execCommand('copy') ? 'Copied' : 'Press Ctrl+C to copy'
})

elements.refreshFilesButton.addEventListener('click', async () => {
  const projectPath = readProjectPath()
  if (!projectPath) {
    return
  }

  await refreshFileBrowser(projectPath)
})

elements.openActiveFolderButton.addEventListener('click', async () => {
  const projectPath = readProjectPath()
  if (!projectPath) {
    return
  }

  await revealPath(projectPath)
})

elements.filesSearchInput.addEventListener('input', () => {
  renderCurrentFileBrowser()
})
elements.filesShowRaw.addEventListener('change', renderCurrentFileBrowser)

// Raw data and analysis each show their own files (see view-filter.js).
const visibleEntries = (entries) =>
  entries.filter((entry) => !isHiddenInView(entry.relativePath, { mode: state.view?.mode, showRaw: elements.filesShowRaw.checked }))

elements.filesOutput.addEventListener('click', async (event) => {
  const target = event.target.closest('[data-entry-path]')
  if (!target) {
    return
  }

  event.preventDefault()
  const targetPath = target.getAttribute('data-entry-path')
  if (!targetPath) {
    return
  }

  await revealPath(targetPath)
})

// Get / Free up space / Unlock from a Files row (relativePath, relative to the folder being browsed) or, from the
// toolbar, on everything (relativePath null).
async function runDataAction(action, button, relativePath) {
  const projectPath = state.fileBrowserProject ?? readProjectPath()
  if (!projectPath) {
    return
  }
  const paths = relativePath ? [relativePath] : []

  if (action === 'drop') {
    const scope = relativePath ? `"${relativePath}"` : 'all downloaded data in this folder'
    const confirmed = window.confirm(
      `Free up space by removing the local copy of ${scope}?\n\n` +
        '- Only removed when another copy (your remote or backup) is confirmed. Otherwise nothing happens.\n' +
        '- Files stay listed; use Get to download them again.\n\n' +
        'Continue?'
    )
    if (!confirmed) {
      return
    }
  }

  if (action === 'unlock') {
    const confirmed = window.confirm(
      'Unlock replaces the link to this file with a real, editable copy.\n\n' +
        '- This roughly doubles disk usage for the file until you Save again.\n' +
        '- Run Save afterward to put it back under normal DataLad tracking.\n\n' +
        'Continue?'
    )
    if (!confirmed) {
      return
    }
  }

  if (action === 'get' && paths.length === 0) {
    if (state.rootProjectIsBids && projectPath === state.rootProjectPath) {
      // Same path as the Choose data panel: every missing file, in batches, stopping at the first failure.
      let files = null
      try {
        files = await api.listDataFiles(projectPath)
      } catch {
        // count and size unknown: the confirm says so
      }
      if (!window.confirm(`Download everything that is not on this computer yet?\n\n${describeGetAll(files)}\nThis can take a long time and use a lot of disk space.\n\nContinue?`)) {
        return
      }
      if (!files) {
        await runWorkflowCommand('get', { projectPath, paths: [] }, button)
      } else {
        if (!startSequence(state.dataSequence)) {
          setLastActionState('Another download or removal is still running.', 'warning')
          return
        }
        let outcome
        try {
          outcome = await runSelectedBatches({
            mode: 'get',
            paths: planGetAll(files),
            run: (_name, batch) =>
              runWorkflowCommand('get', { projectPath, paths: batch }, button, undefined, { progressTotal: batch.length, skipBackgroundRefresh: true }),
            shouldStop: shouldStopSequence,
            onProgress: showPartProgress
          })
        } finally {
          endSequence()
        }
        if (!runStillCurrent({ panelProject: state.dataPanel.project, rootProject: state.rootProjectPath, runProject: projectPath })) return
        if (!outcome.ok) {
          const left = outcome.failedPaths.length + outcome.remainingPaths.length
          setLastActionState(outcome.stopped ? 'Stopped. The rest was not touched.' : `${left} files were not downloaded. Details are shown below.`, 'warning')
        }
      }
      await refreshAfterSequence(projectPath)
      void loadDataPanelIfOpen()
      return
    }
    const missing = projectPath === state.rootProjectPath ? state.projectHealthSnapshot?.missingContentCount : null
    const how = typeof missing === 'number' ? `${missing} ${missing === 1 ? 'file in this folder is' : 'files in this folder are'} not downloaded yet.` : 'How many files and how big they are is not known.'
    if (!window.confirm(`Download everything that is not on this computer yet?\n\n${how}\nThis can take a long time and use a lot of disk space.\n\nContinue?`)) {
      return
    }
  }

  // ponytail: total known only for "get everything" in the root dataset.
  const progressTotal =
    action === 'get' && paths.length === 0 && projectPath === state.rootProjectPath
      ? state.projectHealthSnapshot?.missingContentCount ?? null
      : null
  await runWorkflowCommand(action, { projectPath, paths }, button, undefined, { progressTotal })
  if (action !== 'unlock') recheckAfterData()
  await refreshFileBrowser(projectPath)
}

elements.filesOutput.addEventListener('click', async (event) => {
  const target = event.target.closest('[data-data-action]')
  if (!target) {
    return
  }

  event.preventDefault() // the buttons sit inside a folder's <summary>; don't also expand or collapse it
  await runDataAction(target.getAttribute('data-data-action'), target, target.getAttribute('data-data-path'))
})

// ---- Choose data ----------------------------------------------------------------------------------------------
const dataPanelPlan = (mode) => planPaths(state.dataPanel.files, state.dataPanel.selection, mode)

function describeCount(files) {
  const { count, bytes, unknownSize } = summarize(files)
  return `${count} ${count === 1 ? 'file' : 'files'}${unknownSize >= count ? ', size unknown' : `, about ${formatBytes(bytes)}`}`
}

// Downloads and removals change what the validator sees, but nothing git records, so the kept answer looks current.
function recheckAfterData() {
  if (state.rootProjectCheck) void refreshValidity(state.rootProjectPath, { fresh: true })
}

// Batches run quietly; the status, health and file list are refreshed once when the whole sequence is over.
async function refreshAfterSequence(projectPath) {
  recheckAfterData()
  void refreshLastCommitMeta(projectPath)
  void refreshWorkingTreeStatus(projectPath)
  void refreshProjectHealth(projectPath, { fresh: true })
  await refreshFileBrowser(projectPath)
}

const endSequence = () => {
  state.dataSequence.running = false
  updateDataPanelButtons()
}

const showPartProgress = ({ batch, batches }) => {
  if (batches > 1) elements.dataPanelNote.textContent = `Part ${batch} of ${batches} done…`
}

function updateDataPanelVisibility() {
  const shown = state.rootProjectIsBids && Boolean(state.rootProjectPath) && state.fileBrowserProject === state.rootProjectPath
  elements.dataPanelSection.hidden = !shown
  if (!shown) {
    elements.dataPanelSection.open = false
  }
}

// Disabled while any command runs, and per button when its own list is empty.
function updateDataPanelButtons() {
  const running = state.pendingCommands.size > 0 || state.dataSequence.running
  const download = document.getElementById('data-panel-download')
  const free = document.getElementById('data-panel-free')
  if (!download || !free) return
  download.disabled = computeDataPanelGating({ commandRunning: running, count: state.dataPanel.getCount ?? 0 }).disabled
  free.disabled = computeDataPanelGating({ commandRunning: running, count: state.dataPanel.dropCount ?? 0 }).disabled
}

function renderDataPanelNow() {
  const { files, selection } = state.dataPanel
  const getFiles = planPaths(files, selection, 'get')
  const dropFiles = planPaths(files, selection, 'drop')
  const byPath = new Map(files.map((f) => [f.path, f]))
  state.dataPanel.getCount = getFiles.length
  state.dataPanel.dropCount = dropFiles.length
  const focusedId = document.activeElement?.id
  elements.dataPanelBody.innerHTML = renderDataPanel({
    groups: buildFilterGroups(files, selection),
    selection,
    open: state.dataPanel.open,
    summary: summarize(getFiles.map((p) => byPath.get(p))),
    fileCount: files.length,
    fitCount: getFiles.length + dropFiles.length + selectFiles(files, selection, 'kept').length
  })
  document.getElementById('data-panel-download').title =
    `Download ${describeCount(getFiles.map((p) => byPath.get(p)))} to this computer`
  document.getElementById('data-panel-free').title =
    `Free up ${describeCount(dropFiles.map((p) => byPath.get(p)))} on this computer`
  elements.dataPanelFreeSummary.textContent = dropFiles.length
    ? `Free up space would remove ${describeCount(dropFiles.map((p) => byPath.get(p)))} from this computer.`
    : ''
  updateDataPanelButtons()
  if (focusedId) document.getElementById(focusedId)?.focus() // the list is redrawn on every tick; keep keyboard focus
}

function resetDataPanel() {
  state.dataPanel = { project: state.rootProjectPath, files: [], selection: {}, unsafePaths: [], unsafeProject: null }
  elements.dataRecklessOffer.hidden = true
  closeRecklessDialog()
  elements.dataPanelNote.textContent = ''
  elements.setupRemoteNote.textContent = ''
  elements.dataPanelFreeSummary.textContent = ''
  elements.dataPanelBody.textContent = ''
  if (elements.dataPanelSection.open) void loadDataPanel()
}

function loadDataPanelIfOpen() {
  return elements.dataPanelSection.open ? loadDataPanel() : undefined
}

// keepNote: the caller just set a result note (failure, stop); the reload must not wipe it.
async function loadDataPanel({ keepNote = false } = {}) {
  const projectPath = state.rootProjectPath
  if (!projectPath) return
  if (state.dataPanel.project !== projectPath) {
    state.dataPanel = { project: projectPath, files: [], selection: {}, unsafePaths: [], unsafeProject: null }
    elements.dataRecklessOffer.hidden = true
  }
  if (!keepNote) elements.dataPanelNote.textContent = 'Looking at your files…'
  try {
    const files = await api.listDataFiles(projectPath)
    if (state.dataPanel.project !== projectPath) return
    state.dataPanel.files = listable(files)
    if (!keepNote) elements.dataPanelNote.textContent = '' // an empty list is explained by the panel itself
  } catch (error) {
    if (state.dataPanel.project !== projectPath || state.rootProjectPath !== projectPath) return
    elements.dataPanelNote.textContent = `Could not read the file list: ${String(error.message)}`
    elements.dataPanelBody.textContent = ''
    return
  }
  renderDataPanelNow()
}

elements.dataPanelSection.addEventListener('toggle', () => {
  if (elements.dataPanelSection.open) void loadDataPanel()
})

const boxValues = (group) =>
  [...elements.dataPanelBody.querySelectorAll('input[data-group]')]
    .filter((box) => box.getAttribute('data-group') === group)
    .map((box) => box.getAttribute('data-value'))

function setAllInGroup(group, all) {
  state.dataPanel.selection = setGroup(state.dataPanel.selection, group, boxValues(group), all)
  renderDataPanelNow()
}

// Which lists are open is kept for the redraw after every tick. toggle does not bubble, so listen on the way down.
elements.dataPanelBody.addEventListener(
  'toggle',
  (event) => {
    const key = event.target.getAttribute?.('data-fold')
    if (key != null) state.dataPanel.open = { ...state.dataPanel.open, [key]: event.target.open }
  },
  true
)

elements.dataPanelBody.addEventListener('change', (event) => {
  const box = event.target.closest('input[data-group]')
  if (!box) return
  const group = box.getAttribute('data-group')
  state.dataPanel.selection = toggleValue(state.dataPanel.selection, group, box.getAttribute('data-value'), box.checked, boxValues(group))
  renderDataPanelNow()
})

elements.dataPanelBody.addEventListener('click', (event) => {
  const button = event.target.closest('button')
  if (!button) return
  const all = button.getAttribute('data-group-all')
  const none = button.getAttribute('data-group-none')
  if (all != null) {
    setAllInGroup(all, true)
  } else if (none != null) {
    setAllInGroup(none, false)
  } else if (button.id === 'data-panel-download') {
    void runDataPanelAction('get', button)
  } else if (button.id === 'data-panel-free') {
    void runDataPanelAction('drop', button)
  }
})

// Download selected / Free up space: the chosen files and their companions, in batches; the first failure or Stop ends it.
async function runDataPanelAction(mode, button) {
  const projectPath = state.rootProjectPath
  if (!projectPath) return
  if (!panelMatchesProject(state.dataPanel, projectPath)) {
    elements.dataPanelNote.textContent = 'The project changed. Close and open Choose data again.'
    return
  }
  const { files, selection } = state.dataPanel
  const byPath = new Map(files.map((f) => [f.path, f]))
  const planned = dataPanelPlan(mode).map((p) => byPath.get(p))
  if (!planned.length) return
  if (mode === 'drop') {
    const ok = window.confirm(
      `Free up space by removing ${describeCount(planned)} from this computer?\n\n` +
        '- Only removed when another copy (your remote or backup) is confirmed. Otherwise nothing happens.\n' +
        '- Files stay listed; use Download to get them back.\n\nContinue?'
    )
    if (!ok) return
  }
  if (!startSequence(state.dataSequence)) {
    elements.dataPanelNote.textContent = 'Another download or removal is still running. Wait for it to finish.'
    return
  }
  try {
    elements.dataRecklessOffer.hidden = true
    state.dataPanel.unsafePaths = []
    state.dataPanel.unsafeProject = null
    elements.dataPanelNote.textContent = ''
    const outcome = await runSelectedBatches({
      mode,
      files,
      selection,
      run: (_name, paths) =>
        runWorkflowCommand(mode, { projectPath, paths }, button, undefined, { progressTotal: paths.length, skipBackgroundRefresh: true }),
      shouldStop: shouldStopSequence,
      onProgress: showPartProgress
    })
    // The user may have opened another project meanwhile: then this result must not touch the panel.
    if (!runStillCurrent({ panelProject: state.dataPanel.project, rootProject: state.rootProjectPath, runProject: projectPath })) return
    if (!outcome.ok && !outcome.stopped && mode === 'drop' && needsRecklessOffer(outcome)) {
      state.dataPanel.unsafeProject = projectPath
      state.dataPanel.unsafePaths = outcome.failedPaths // only what the safe drop refused, never the untried rest
      elements.dataRecklessOffer.hidden = false
    }
    elements.dataPanelNote.textContent = describeActionNote(mode, outcome)
    await loadDataPanel({ keepNote: true })
    await refreshAfterSequence(projectPath)
  } finally {
    endSequence()
  }
}

// Delete the whole project folder (Setup > Danger zone). The main process checks everything again; this page only
// asks. Folder and project names come from the disk, so they are only ever put in with textContent.
const deleteProjectFocus = trapFocus(elements.deleteProjectOverlay)
let deleteProjectTarget = null // { projectPath, name } the dialog was opened for

function closeDeleteProjectDialog() {
  elements.deleteProjectName.value = '' // nothing is remembered between uses
  elements.deleteProjectConfirm.disabled = true
  elements.deleteProjectOverlay.hidden = true
  deleteProjectTarget = null
  deleteProjectFocus.restore()
}

elements.deleteProjectOpen.addEventListener('click', async () => {
  const projectPath = readProjectPath()
  if (!projectPath) return
  elements.deleteProjectNote.textContent = ''
  let preview
  try {
    preview = await api.getDeletionPreview(projectPath)
  } catch (error) {
    elements.deleteProjectNote.textContent = deleteRefusedNote(error?.message)
    return
  }
  if (elements.commandProjectPath.value.trim() !== projectPath) return // the project changed while we looked
  deleteProjectTarget = { projectPath, name: preview.name }
  elements.deleteProjectFolder.textContent = preview.projectPath
  elements.deleteProjectSize.textContent = describeFolderSize(preview)
  elements.deleteProjectNameLabel.textContent = preview.name
  const lines = describeDeletionRisk(preview.risk)
  elements.deleteProjectWarnings.replaceChildren(...lines.map((line) => Object.assign(document.createElement('li'), { textContent: line })))
  elements.deleteProjectRisk.hidden = lines.length === 0
  elements.deleteProjectName.value = ''
  elements.deleteProjectConfirm.disabled = true
  deleteProjectFocus.remember()
  elements.deleteProjectOverlay.hidden = false
  elements.deleteProjectName.focus()
})
elements.deleteProjectName.addEventListener('input', () => {
  elements.deleteProjectConfirm.disabled = !projectNameMatches(elements.deleteProjectName.value, deleteProjectTarget?.name)
})
elements.deleteProjectCancel.addEventListener('click', closeDeleteProjectDialog)
elements.deleteProjectOverlay.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeDeleteProjectDialog()
})
elements.deleteProjectForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  const target = deleteProjectTarget
  const typed = elements.deleteProjectName.value
  if (!target || !projectNameMatches(typed, target.name)) return // fails closed
  closeDeleteProjectDialog()
  elements.deleteProjectNote.textContent = 'Deleting…'
  try {
    const result = await api.deleteProject({ projectPath: target.projectPath, name: typed })
    if (!result?.deleted) {
      elements.deleteProjectNote.textContent = 'Nothing was deleted.'
      return
    }
    const rest = withoutProject(
      { recentProjects: state.recentProjects, emojiByPath: state.recentProjectEmojiByPath, titleByPath: state.recentProjectTitleByPath },
      target.projectPath
    )
    state.recentProjects = rest.recentProjects
    state.recentProjectEmojiByPath = rest.emojiByPath
    state.recentProjectTitleByPath = rest.titleByPath
    persistRecentProjects()
    renderRecentProjects()
    if (state.rootProjectPath === target.projectPath) {
      state.rootProjectPath = null
      elements.commandProjectPath.value = ''
      renderView(null)
      setProjectDependentSectionsVisible(false)
      setOnboardingExpanded(true)
      renderStartNotice()
    }
    elements.deleteProjectNote.textContent = ''
    setLastActionState(`Deleted "${target.name}" from this computer.`, 'success')
  } catch (error) {
    elements.deleteProjectNote.textContent = 'Could not delete the whole project. Some files may be left. Nothing on a remote was touched.'
    elements.commandOutput.textContent = String(error.message)
    setLastActionState('Delete project failed.', 'error')
  }
})

const recklessFocus = trapFocus(elements.recklessOverlay)

function closeRecklessDialog() {
  elements.recklessWord.value = '' // nothing is remembered between uses
  elements.recklessConfirm.disabled = true
  elements.recklessOverlay.hidden = true
  recklessFocus.restore()
}

elements.dataRecklessOpen.addEventListener('click', () => {
  const count = state.dataPanel.unsafePaths.length
  if (!count) return
  elements.recklessCount.textContent = describeRecklessDialog(state.dataPanel.unsafePaths)
  elements.recklessPaths.textContent = previewPaths(state.dataPanel.unsafePaths) // textContent: file names are never read as HTML
  elements.recklessWord.value = ''
  elements.recklessConfirm.disabled = true
  recklessFocus.remember()
  elements.recklessOverlay.hidden = false
  elements.recklessWord.focus()
})
elements.recklessWord.addEventListener('input', () => {
  elements.recklessConfirm.disabled = !isDeleteWord(elements.recklessWord.value)
})
elements.recklessCancel.addEventListener('click', closeRecklessDialog)
elements.recklessOverlay.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeRecklessDialog()
})
elements.recklessForm.addEventListener('submit', (event) => {
  event.preventDefault()
  void runRecklessDrop()
})

// Only after the typed word, only on what the normal drop could not remove. The main process asks once more per batch.
async function runRecklessDrop() {
  if (!isDeleteWord(elements.recklessWord.value)) return // fails closed
  const projectPath = state.rootProjectPath
  if (!canRunReckless({ unsafeProject: state.dataPanel.unsafeProject, panelProject: state.dataPanel.project, rootProject: projectPath })) {
    closeRecklessDialog()
    elements.dataPanelNote.textContent = 'The project changed, so nothing was deleted.'
    return
  }
  const paths = [...state.dataPanel.unsafePaths]
  closeRecklessDialog()
  if (!projectPath || !paths.length) return
  if (!startSequence(state.dataSequence)) {
    elements.dataPanelNote.textContent = 'Another download or removal is still running. Nothing was deleted.'
    return
  }
  try {
    state.dataPanel.unsafePaths = []
    state.dataPanel.unsafeProject = null
    elements.dataRecklessOffer.hidden = true
    const outcome = await runSelectedBatches({
      mode: 'drop',
      paths,
      run: (_name, batch) =>
        runWorkflowCommand('dropReckless', { projectPath, paths: batch }, elements.dataRecklessOpen, undefined, { skipBackgroundRefresh: true }),
      shouldStop: shouldStopSequence,
      onProgress: showPartProgress
    })
    if (!runStillCurrent({ panelProject: state.dataPanel.project, rootProject: state.rootProjectPath, runProject: projectPath })) return
    elements.dataPanelNote.textContent = describeActionNote('reckless', outcome)
    await loadDataPanel({ keepNote: true })
    await refreshAfterSequence(projectPath)
  } finally {
    endSequence()
  }
}

elements.filesGetAllButton.addEventListener('click', () => runDataAction('get', elements.filesGetAllButton, null))
elements.filesFreeAllButton.addEventListener('click', () => runDataAction('drop', elements.filesFreeAllButton, null))

// Generic, non-BIDS-specific action: promotes any untracked top-level folder
// into its own nested dataset. Defaults text2git only when the open project
// is already flagged BIDS, so the action itself stays useful for any
// growing superdataset, not just BIDS ones. This is also the retry path for
// any candidate that failed during Create Project's BIDS adopt sequence.
elements.filesOutput.addEventListener('click', async (event) => {
  const target = event.target.closest('[data-convert-subdataset-path]')
  if (!target) {
    return
  }

  event.preventDefault()
  const relativePath = target.getAttribute('data-convert-subdataset-path')
  const projectPath = state.rootProjectPath
  if (!relativePath || !projectPath) {
    return
  }

  const confirmed = window.confirm(
    `Convert "${relativePath}" into its own nested dataset?\n\n` +
      '- Its existing content will be saved into the new subdataset.\n' +
      (state.rootProjectIsBids ? '- Text files inside it will be kept in Git (text2git).\n' : '') +
      '- The parent project will then be saved to register it.\n\n' +
      'Continue?'
  )
  if (!confirmed) {
    return
  }

  const procedure = state.rootProjectIsBids ? BIDS_PROCEDURE : undefined
  showGlobalBusyOverlay(`Converting ${relativePath}…`)
  let createResult, saveSubResult, saveRootResult
  const stopped = (result) => {
    elements.commandOutput.innerHTML = renderCommandResult(result)
    setLastActionState('Stopped.', 'warning')
    void refreshWorkingTreeStatus(projectPath)
    void refreshFileBrowser(projectPath)
  }
  try {
    // Plain git/git-annex, about 3x faster. A folder that already has its own .git, .datalad or .gitattributes (for
    // example one that was set up halfway) is the one case left to DataLad, which can merge with those.
    createResult = await runWorkflowCommand(
      'nestSubdataset',
      { projectPath, relativePath, procedure },
      target,
      `Converting ${relativePath}…`,
      { skipBackgroundRefresh: true }
    )
    if (shouldStopSequence(createResult)) {
      return stopped(createResult)
    }

    if (createResult?.userError?.code === 'NEST_NEEDS_DATALAD') {
      createResult = await runWorkflowCommand(
        'createSubdataset',
        { projectPath, relativePath, procedure, force: true },
        target,
        `Converting ${relativePath}…`,
        { skipBackgroundRefresh: true }
      )
      if (shouldStopSequence(createResult)) {
        return stopped(createResult)
      }
      if (createResult?.ok) {
        updateGlobalBusyOverlay(`Saving ${relativePath} contents…`, 1, 3)
        saveSubResult = await runWorkflowCommand(
          'save',
          { projectPath: `${projectPath}/${relativePath}`, message: `Add existing ${relativePath} content` },
          target,
          `Saving ${relativePath} contents…`,
          { skipBackgroundRefresh: true }
        )
        if (shouldStopSequence(saveSubResult)) {
          return stopped(saveSubResult)
        }
      }
    }

    if (!createResult?.ok) {
      elements.commandOutput.innerHTML = renderCommandResult(
        createResult ?? { ok: false, commandName: 'nestSubdataset' }
      )
      setLastActionState(`Could not convert ${relativePath}.`, 'error')
      return
    }
    if (!saveSubResult || saveSubResult.ok) {
      await api.linkSubdatasetSource(projectPath, relativePath).catch(() => {})
    }

    updateGlobalBusyOverlay('Saving parent project…', 2, 3)
    saveRootResult = await runWorkflowCommand(
      'save',
      { projectPath, message: `Register ${relativePath} as a subdataset` },
      target,
      'Saving parent project…',
      { skipBackgroundRefresh: true }
    )
  } finally {
    hideGlobalBusyOverlay()
  }

  elements.commandOutput.innerHTML = renderCommandResult(saveRootResult ?? saveSubResult ?? createResult)
  setLastActionState(
    saveRootResult?.ok ? `Converted ${relativePath} to a subdataset.` : `Converted ${relativePath}, but saving it into the parent project failed.`,
    saveRootResult?.ok ? 'success' : 'warning'
  )

  void api.ignoreOsNoiseFiles(projectPath).catch(() => {})
  await refreshDatasetList(projectPath)
  await refreshFileBrowser(projectPath)
  await refreshWorkingTreeStatus(projectPath)
})

api.onFilesChanged(({ projectPath }) => {
  if (!projectPath || projectPath !== state.rootProjectPath) {
    return
  }

  if (state.pendingCommands.size > 0) {
    deferWatchedChange()
    return
  }

  void recheckView()

  void refreshWorkingTreeStatus(state.rootProjectPath)
  void refreshFileBrowser(state.fileBrowserProject ?? state.rootProjectPath)
})

// A change seen while a command runs is looked at when it ends.
function deferWatchedChange() {
  state.watchRefreshPending = true
  state.statusCurrentFor = null // whatever was looked at before this is out of date
}

// Makes `projectPath` the open project. false: it was not opened, or a later open took over.
async function detectProjectType(projectPath) {
  const token = nextRequestToken('open')
  const latest = () => isLatestRequestToken('open', token)
  const switching = projectPath !== state.rootProjectPath
  setSwitching(switching)
  const doneBlur = switching ? blurWhileSlow('Opening your project…') : () => {}
  try {
    const result = await api.detectProject(projectPath)
    if (!latest()) return false
    elements.classificationOutput.hidden = false
    elements.classificationOutput.innerHTML = renderProjectCheckOutput(result)
    state.rootProjectPath = projectPath
    elements.commandProjectPath.value = projectPath
    state.rootProjectClassification = result.classification
    state.rootProjectIsBids = Boolean(result.isBids)
    resetDataPanel()
    updateDataPanelVisibility()
    state.rootProjectPrism = null
    state.rootProjectCheck = null
    showCheckNote('')
    setCurrentProjectHeader(projectPath, result.classification)
    void refreshPrismInspect(projectPath)
    void refreshValidity(projectPath)
    rememberRecentProject(projectPath)
    void api.setWatchedProject(projectPath)
    // Best-effort, fire-and-forget: always exclude OS noise files (.DS_Store
    // etc.) from every dataset in this project, no user action required.
    void api.ignoreOsNoiseFiles(projectPath).catch(() => {})
    setLastActionState(`Project check finished: ${friendlyProjectTypeLabel(result.classification)}.`, 'success')
    // refreshDatasetList already refreshes working tree/recent commits for
    // the resolved active path on success — repeating them here would spawn
    // the same real git subprocesses a second time for no reason and was
    // making project opens feel sluggish. Only fall back to refreshing them
    // directly if dataset listing itself failed and skipped that work.
    const datasetsRefreshed = await refreshDatasetList(projectPath)
    if (!datasetsRefreshed) {
      await refreshBranchList(projectPath) // raw data or analysis must show
      await refreshWorkingTreeStatus(projectPath)
    }
    if (latest()) setSwitching(false) // the file list may take long: not worth waiting for
    doneBlur()
    state.endViewBlur?.()
    await refreshFileBrowser(elements.commandProjectPath.value.trim() || projectPath)
    return true
  } catch (error) {
    if (!latest()) return false
    // The project that was open stays the one that is acted on.
    elements.commandProjectPath.value = state.rootProjectPath ?? ''
    elements.classificationOutput.hidden = false
    elements.classificationOutput.textContent = String(error.message)
    setLastActionState('Could not check this project folder.', 'error')
    return false
  } finally {
    doneBlur()
    if (latest()) setSwitching(false)
  }
}

function readProjectPath() {
  if (state.switching) {
    setLastActionState('Wait: your project is still opening.', 'warning')
    return null
  }
  const path = elements.commandProjectPath.value.trim()
  if (!path) {
    elements.commandOutput.textContent = 'Set an active project folder first.'
    setLastActionState('Set an active project folder first.', 'error')
    return null
  }
  return path
}

function renderRunningCommands() {
  const runs = [...state.activeRuns.values()]
  elements.runningCommands.hidden = runs.length === 0
  elements.runningCommands.innerHTML = renderRunningRows(runs)
}

function showRunLine(run, line) {
  run.line = line
  const span = elements.runningCommands.querySelector(`[data-run-row="${CSS.escape(run.runId)}"] .running-line`)
  if (span) {
    span.textContent = line
  }
}

// own: the person's own program (Run & record), whose output is shown as it is.
function trackRun(runId, label, total = null, own = false) {
  const run = { runId, label, line: '', stopping: false, total, progress: '', own }
  run.calm = createCalmText((line) => showRunLine(run, line))
  state.activeRuns.set(runId, run)
  renderRunningCommands()
}

function untrackRun(runId) {
  state.activeRuns.get(runId)?.calm.stop()
  state.activeRuns.delete(runId)
  renderRunningCommands()
}

// Activity arrives several times a second: plain words, held long enough to read.
// Only the text node is updated, so the Cancel button keeps focus instead of being re-rendered under the user.
api.onCommandActivity(({ runId, line }) => {
  const nested = parseNestProgress(line)
  if (nested && !elements.globalBusyOverlay.hidden) {
    updateGlobalBusyOverlay(`Nesting folders… (${nested.done} of ${nested.total})`, nested.done, nested.total)
  }
  const run = state.activeRuns.get(runId)
  if (!run) {
    return
  }
  if (run.own) {
    showRunLine(run, formatActivityLine(line))
    return
  }
  const words = describeActivity(formatActivityLine(line))
  if (words) {
    run.calm.push(words)
  }
})

// Only the Save button follows the steps: other saves (project setup) keep their own label.
api.onCommandStep(({ runId, step }) => {
  if (runId !== state.saveStep?.runId) return
  const words = step === 'checking' ? 'Checking your data…' : step === 'sending' ? 'Sending…' : state.saveStep.saving
  elements.saveProjectButton.textContent = words
  if (!elements.globalBusyOverlay.hidden && !state.sequenceStopRequested) updateGlobalBusyOverlay(words) // the blurred window follows too
})

// A send reports folders as well as files; both are shown.
api.onCommandProgress(({ runId, done, folders }) => {
  const run = state.activeRuns.get(runId)
  if (!run) {
    return
  }
  if (folders) {
    run.folderProgress = formatFolderProgress(folders.done, folders.total)
  } else {
    run.fileProgress = formatProgress(done, run.total)
  }
  run.progress = [run.folderProgress, run.fileProgress].filter(Boolean).join(' · ')
  const span = elements.runningCommands.querySelector(`[data-run-row="${CSS.escape(runId)}"] .running-progress`)
  if (span) {
    span.textContent = run.progress
  } else {
    renderRunningCommands()
  }
})

// The busy overlay covers the whole window, so the strip's Cancel buttons are
// unreachable under it: Stop cancels the step being waited for (a download beside
// it carries on), or without one every active run, and marks the whole
// multi-step sequence as stopped, so no further step starts.
function stopBusyStep() {
  state.sequenceStopRequested = true
  elements.globalBusyText.textContent = 'Stopping…'
  const own = state.activeRuns.get(state.blurRunId)
  for (const run of own ? [own] : state.activeRuns.values()) {
    run.stopping = true
    void api.cancelCommand(run.runId)
  }
  renderRunningCommands()
}

elements.globalBusyStop.addEventListener('click', stopBusyStep)

elements.runningCommands.addEventListener('click', (event) => {
  const button = event.target.closest('[data-cancel-run]')
  const run = button && state.activeRuns.get(button.dataset.cancelRun)
  if (!run || run.stopping) {
    return
  }
  run.stopping = true
  renderRunningCommands()
  void api.cancelCommand(run.runId)
})

async function runWorkflowCommand(commandName, request, button = null, busyLabelOverride = undefined, options = {}) {
  const { skipBackgroundRefresh = false, progressTotal = null } = options

  if (state.sequenceStopRequested) {
    return cancelledResult(commandName)
  }

  // Whatever commits, sends or merges waits until the window shows the folder it would act on.
  if (state.switching || (state.pendingView && commandName !== 'switchBranch')) {
    // These change no history and send nothing; a download started before keeps going.
    if (!['get', 'drop', 'verify', 'cloneInstall', 'createProject'].includes(commandName)) {
      setLastActionState('Wait: your project is still opening.', 'warning')
      return null
    }
  }

  if (shouldBlockForIdentity(commandName, state.gitIdentity)) {
    // Re-read once: the identity may have been fixed in a terminal since launch.
    await refreshGitIdentity()
    if (shouldBlockForIdentity(commandName, state.gitIdentity)) {
      const blocked = identityMissingResult(commandName)
      elements.commandOutput.innerHTML = renderCommandResult(blocked)
      openIdentityDialog()
      return blocked
    }
  }

  if (state.pendingCommands.has(commandName)) {
    setLastActionState(`${actionLabel(commandName)} is already running.`, 'warning')
    return null
  }

  state.pendingCommands.add(commandName)
  syncDisconnectGating()
  const runId = createRunId()
  trackRun(runId, actionLabel(commandName), progressTotal, commandName === 'run')
  const pathCount = Array.isArray(request.paths) ? request.paths.length : 0
  if (commandName === 'save' && button === elements.saveProjectButton) {
    state.saveStep = { runId, saving: pathCount > BUSY_LABEL_FILE_COUNT_THRESHOLD ? `Saving ${pathCount} files…` : 'Saving…' }
  }
  setButtonBusy(button, true, busyLabelOverride)
  let doneBlur = () => {}
  if (BLUR_TEXT[commandName]) {
    if (!NO_BLUR_STOP.has(commandName)) setBlurRun(runId)
    doneBlur = blurWhileSlow(BLUR_TEXT[commandName])
  }

  const openAtStart = state.rootProjectPath
  if (commandName === 'save') state.statusLook = null

  try {
    const result = await api.runCommand(commandName, request, runId)
    // Another project may have been opened meanwhile: refreshing the one that was left would draw over the new one.
    const left = state.rootProjectPath !== openAtStart

    const nextProjectPath = request.projectPath ?? request.targetPath
    if (commandName === 'save' && nextProjectPath) void refreshValidity(nextProjectPath) // a blocked Save too: the badge shows why
    if (commandName === 'save' && result.ok && nextProjectPath) void refreshPrismInspect(nextProjectPath)
    let saveSummary = null
    if (result.ok && nextProjectPath) {
      // Multi-step automated sequences (BIDS nesting, batch conversions) call
      // this back-to-back many times in a row — these fire-and-forget refreshes
      // spawn their own `git status`/`git log` processes against the same repo,
      // which can race the NEXT step's git command for .git/index.lock. Callers
      // doing their own final refresh after the whole sequence pass this to skip
      // the per-step ones entirely, rather than relying solely on ProcessRunner's
      // retry-on-lock-contention as the only safety net.
      if (!skipBackgroundRefresh && !left) {
        void refreshLastCommitMeta(nextProjectPath)
        if (commandName === 'createBranch' || commandName === 'switchBranch') {
          void refreshBranchList(nextProjectPath)
        }
        state.statusLook = refreshWorkingTreeStatus(nextProjectPath)
        state.statusCurrentFor = nextProjectPath
        void refreshProjectHealth(nextProjectPath, { fresh: true })
      }

      if (commandName === 'save') {
        saveSummary = await buildSaveSummary(nextProjectPath, request.paths ?? [])
      }
    }

    elements.commandOutput.innerHTML = renderCommandResult(result, saveSummary)

    if (!result.ok && result.userError?.code === 'REPO_LOCKED' && nextProjectPath) {
      addLockRecoveryAction(commandName, request, button, nextProjectPath)
    }

    if (!result.ok && nextProjectPath && !skipBackgroundRefresh && !left) {
      void refreshWorkingTreeStatus(nextProjectPath)
      state.statusCurrentFor = nextProjectPath
      // A send that failed half-way may still have sent something: the "not sent yet" count must be current.
      if (result.cancelled || commandName === 'push') {
        void refreshProjectHealth(nextProjectPath, { fresh: true })
      }
    }

    if (result.notSent) {
      setLastActionState(notSentText(result.notSent, { hasAnalyses: hasAnalyses() }), 'warning')
    } else if (result.ok) {
      // A file replaced by two copies must be said here, not only in the details below.
      const both = result.warnings?.find((warning) => warning.code === 'BOTH_VERSIONS_KEPT')
      setLastActionState(
        both?.message ?? (result.warnings?.length
          ? `${actionLabel(commandName)} completed with advisories.`
          : `${actionLabel(commandName)} completed.`),
        result.warnings?.length ? 'warning' : 'success'
      )
    } else if (result.cancelled) {
      setLastActionState('Stopped.', 'warning')
    } else {
      // These name what to do; anything else is read in the details below.
      const code = result.userError?.code
      const says = Boolean(result.userError?.copyText) || ['OTHER_END_AHEAD', 'OTHER_END_MISSING'].includes(code) || (code === 'MERGE_CONFLICT' && commandName === 'update')
      setLastActionState(says ? result.userError.message : `${actionLabel(commandName)} failed.`, 'error', result.userError?.copyText)
    }

    return result
  } catch (error) {
    elements.commandOutput.textContent = String(error.message)
    setLastActionState(`${actionLabel(commandName)} failed.`, 'error')
    return null
  } finally {
    doneBlur() // first: what follows may move the keyboard
    clearBlurRun(runId)
    untrackRun(runId)
    state.pendingCommands.delete(commandName)
    setButtonBusy(button, false)
    syncAttentionRowGating()
    syncDisconnectGating()
    updateSaveButtonState()
    if (['update', 'push'].includes(commandName) && syncShown()) void checkServer()

    if (state.pendingCommands.size === 0 && state.watchRefreshPending) {
      state.watchRefreshPending = false
      void recheckView()
      // Not a second time when the command already looked, after the last change that was seen.
      if (state.statusCurrentFor !== state.rootProjectPath) void refreshWorkingTreeStatus(state.rootProjectPath)
      void refreshFileBrowser(state.fileBrowserProject ?? state.rootProjectPath)
    }
  }
}

// Offered when a command fails with REPO_LOCKED (errors.js): lets the user
// remove the leftover lock from an interrupted operation and immediately
// retry, instead of having to find and delete '.git/index.lock' by hand.
function addLockRecoveryAction(commandName, request, button, projectPath) {
  const actionButton = document.createElement('button')
  actionButton.type = 'button'
  actionButton.className = 'lock-recovery-button'
  actionButton.textContent = 'Remove lock and retry'
  actionButton.addEventListener('click', async () => {
    const confirmed = window.confirm(
      'Only do this if no other Git or DataLad process is currently running for this project. Remove the lock and retry?'
    )
    if (!confirmed) {
      return
    }

    actionButton.disabled = true
    try {
      await api.clearRepositoryLock(projectPath)
      await runWorkflowCommand(commandName, request, button)
    } catch (error) {
      setLastActionState(`Could not remove the lock: ${error.message}`, 'error')
      actionButton.disabled = false
    }
  })

  elements.commandOutput.appendChild(actionButton)
}

async function refreshDatasetList(projectPath) {
  if (!projectPath) {
    return
  }

  const requestToken = nextRequestToken('datasets')

  try {
    const datasets = await api.listDatasets(projectPath)
    if (!isLatestRequestToken('datasets', requestToken)) {
      return null
    }

    state.datasets = datasets
    state.datasetsRootPath = projectPath
    renderIgnoreRulesScope()

    // Save always acts on the whole project, so the active folder is the root (listDatasets always puts the
    // root first); nested datasets stay visible as folders and as "subdataset" entries in What changed.
    const nextPath = projectPath
    elements.commandProjectPath.value = nextPath
    setCurrentProjectHeader(nextPath, classificationForPath(nextPath))
    await refreshBranchList(nextPath)
    await refreshWorkingTreeStatus(nextPath)
    updateSaveButtonState()
    return true
  } catch (error) {
    if (!isLatestRequestToken('datasets', requestToken)) {
      return null
    }

    setLastActionState('Could not load nested datasets.', 'warning')
    elements.commandOutput.textContent = String(error.message)
  }

  return null
}

function buildIgnoreRulesScopeTree(datasets) {
  const root = { name: null, path: '', children: new Map(), isDataset: false }

  for (const dataset of datasets) {
    const segments = dataset.relativePath.split('/')
    let node = root
    let pathSoFar = ''

    segments.forEach((segment, index) => {
      pathSoFar = pathSoFar ? `${pathSoFar}/${segment}` : segment
      if (!node.children.has(segment)) {
        node.children.set(segment, { name: segment, path: pathSoFar, children: new Map(), isDataset: false })
      }
      node = node.children.get(segment)
      if (index === segments.length - 1) {
        node.isDataset = true
      }
    })
  }

  return root
}

function renderIgnoreRulesScopeTreeNode(node, depth) {
  const items = [...node.children.values()]
    .map((child) => {
      const nestedHtml = renderIgnoreRulesScopeTreeNode(child, depth + 1)
      const checked = state.selectedIgnoreScopePaths.has(child.path) ? ' checked' : ''
      const entryHtml = child.isDataset
        ? '<label class="ignore-rules-scope-option">' +
          `<input type="checkbox" class="ignore-rules-scope-toggle" data-scope-path="${escapeHtml(child.path)}"${checked} />` +
          `<span>${escapeHtml(child.name)}</span>` +
          '</label>'
        : `<span class="ignore-rules-scope-folder">${escapeHtml(child.name)}/</span>`

      return `<li class="ignore-rules-scope-node">${entryHtml}${nestedHtml}</li>`
    })
    .join('')

  return items ? `<ul class="ignore-rules-scope-tree-list depth-${depth}">${items}</ul>` : ''
}

function renderIgnoreRulesScope() {
  const datasets = state.datasets ?? []

  const availableRelativePaths = new Set(datasets.map((dataset) => dataset.relativePath))
  for (const selectedPath of [...state.selectedIgnoreScopePaths]) {
    if (!availableRelativePaths.has(selectedPath)) {
      state.selectedIgnoreScopePaths.delete(selectedPath)
    }
  }

  const hasRoot = datasets.some((dataset) => dataset.relativePath === '.')
  elements.ignoreRulesScopeRoot.disabled = !hasRoot
  elements.ignoreRulesScopeRoot.checked = hasRoot && state.selectedIgnoreScopePaths.has('.')

  const nestedDatasets = datasets.filter((dataset) => dataset.relativePath !== '.')
  if (nestedDatasets.length === 0) {
    elements.ignoreRulesScopeTree.innerHTML =
      '<p class="hint-inline">Choose a project to manage ignore rules.</p>'
    elements.ignoreRulesScopeSummaryLabel.textContent = 'Choose parts'
    elements.ignoreRulesScopeSelectAllButton.disabled = datasets.length === 0
    elements.ignoreRulesScopeSelectNoneButton.disabled = datasets.length === 0
  } else {
    const tree = buildIgnoreRulesScopeTree(nestedDatasets)
    elements.ignoreRulesScopeTree.innerHTML = renderIgnoreRulesScopeTreeNode(tree, 0)
    elements.ignoreRulesScopeSummaryLabel.textContent = `Choose parts (${nestedDatasets.length})`
    elements.ignoreRulesScopeSelectAllButton.disabled = false
    elements.ignoreRulesScopeSelectNoneButton.disabled = false
  }

  updateIgnoreRulesApplyState()
}

function updateIgnoreRulesApplyState() {
  const hasScope = state.selectedIgnoreScopePaths.size > 0
  const hasPatterns = elements.ignoreRulesPatterns.value.trim().length > 0
  elements.ignoreRulesApplyButton.disabled = !(hasScope && hasPatterns)
}

elements.ignoreRulesScopeRoot.addEventListener('change', () => {
  if (elements.ignoreRulesScopeRoot.checked) {
    state.selectedIgnoreScopePaths.add('.')
  } else {
    state.selectedIgnoreScopePaths.delete('.')
  }

  updateIgnoreRulesApplyState()
})

elements.ignoreRulesScopeTree.addEventListener('change', (event) => {
  const checkbox = event.target.closest('[data-scope-path]')
  if (!checkbox) {
    return
  }

  const relativePath = checkbox.getAttribute('data-scope-path')
  if (!relativePath) {
    return
  }

  if (checkbox.checked) {
    state.selectedIgnoreScopePaths.add(relativePath)
  } else {
    state.selectedIgnoreScopePaths.delete(relativePath)
  }

  updateIgnoreRulesApplyState()
})

elements.ignoreRulesScopeSelectAllButton.addEventListener('click', () => {
  state.selectedIgnoreScopePaths = new Set((state.datasets ?? []).map((dataset) => dataset.relativePath))
  renderIgnoreRulesScope()
})

elements.ignoreRulesScopeSelectNoneButton.addEventListener('click', () => {
  state.selectedIgnoreScopePaths = new Set()
  renderIgnoreRulesScope()
})

elements.ignoreRulesPatterns.addEventListener('input', () => {
  updateIgnoreRulesApplyState()
})

elements.ignoreRulesAddOsJunkButton.addEventListener('click', () => {
  const commonPatterns = ['.DS_Store', '._*', 'Thumbs.db', 'Desktop.ini']
  const existingLines = elements.ignoreRulesPatterns.value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const mergedLines = [...new Set([...existingLines, ...commonPatterns])]
  elements.ignoreRulesPatterns.value = mergedLines.join('\n')
  updateIgnoreRulesApplyState()
})

elements.ignoreRulesApplyButton.addEventListener('click', async () => {
  const projectPath = state.datasetsRootPath
  if (!projectPath) {
    return
  }

  const patterns = elements.ignoreRulesPatterns.value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const scopePaths = [...state.selectedIgnoreScopePaths]

  if (patterns.length === 0 || scopePaths.length === 0) {
    return
  }

  elements.ignoreRulesApplyButton.disabled = true
  try {
    const results = await api.addIgnorePatterns(projectPath, scopePaths, patterns)
    elements.ignoreRulesOutput.innerHTML = renderIgnoreRulesResult(results)
    elements.ignoreRulesPatterns.value = ''
    setLastActionState('Ignore rules added.', 'success')
    await refreshWorkingTreeStatus(elements.commandProjectPath.value.trim() || projectPath)
  } catch (error) {
    elements.ignoreRulesOutput.textContent = String(error.message)
    setLastActionState('Could not add the ignore rules.', 'error')
  } finally {
    updateIgnoreRulesApplyState()
  }
})

function renderIgnoreRulesResult(results) {
  const rows = results
    .map((result) => {
      const label = result.relativeDatasetPath === '.' ? '(main project folder)' : result.relativeDatasetPath
      const summary = result.addedPatterns.length
        ? `added ${result.addedPatterns.join(', ')}`
        : 'already up to date'
      return `<li>${escapeHtml(label)}: ${escapeHtml(summary)}</li>`
    })
    .join('')

  return `<ul class="history-list">${rows}</ul>`
}

const parentOf = (relativePath) => relativePath.slice(0, Math.max(relativePath.lastIndexOf('/'), 0))

// Folders are read one level at a time, only when expanded; `entries` accumulates
// every folder loaded so far and the existing tree builder lays them out.
async function loadFileDirectory(projectPath, relativeDir, requestToken) {
  const absoluteDir = relativeDir ? `${projectPath}/${relativeDir}` : projectPath
  const result = await api.listFileEntries(projectPath, { dirPath: absoluteDir })
  if (!isLatestRequestToken('files', requestToken)) {
    return false
  }

  const listing = state.fileListing ?? { rootPath: result.rootPath, entries: [], loadedDirs: new Set(), truncatedDirs: new Set() }
  listing.entries = listing.entries
    .filter((entry) => parentOf(entry.relativePath) !== relativeDir)
    .concat(result.entries)
  listing.loadedDirs.add(relativeDir)
  result.truncated ? listing.truncatedDirs.add(relativeDir) : listing.truncatedDirs.delete(relativeDir)
  listing.truncated = listing.truncatedDirs.size > 0
  state.fileListing = listing
  return true
}

const latestFileBrowserRefresh = createRefreshQueue()

function refreshFileBrowser(projectPath) {
  if (!projectPath) {
    return
  }

  if (state.fileBrowserProject !== projectPath) {
    nextRequestToken('files') // a list of the other project that is still on its way is dropped
    state.fileBrowserProject = projectPath
    state.fileListing = null
    state.fileOpenDirs = new Set()
  }
  updateDataPanelVisibility()
  return latestFileBrowserRefresh(projectPath, () => loadFileBrowser(projectPath))
}

async function loadFileBrowser(projectPath) {
  if (state.fileBrowserProject !== projectPath) {
    return
  }

  const requestToken = nextRequestToken('files')

  try {
    // Parents come before children (a folder can only be opened once visible).
    for (const relativeDir of ['', ...state.fileOpenDirs]) {
      if (!(await loadFileDirectory(projectPath, relativeDir, requestToken))) {
        return
      }
    }
    renderCurrentFileBrowser()
  } catch (error) {
    if (!isLatestRequestToken('files', requestToken)) {
      return
    }

    state.fileListing = null
    elements.filesOutput.textContent = `Could not load files: ${String(error.message)}`
  }
}

// Fills just the folder that was opened. Re-rendering the whole list would
// replace every row (losing scroll anchor, focus and hover), so only fall back
// to that when a search filter is active.
function fillOpenedFolder(details, relativeDir) {
  if (elements.filesSearchInput.value.trim() || state.fileListing.truncated || !details.isConnected) {
    renderCurrentFileBrowser()
    return
  }

  const segments = relativeDir.split('/')
  let node = buildFileTree(state.fileListing.rootPath, visibleEntries(state.fileListing.entries))
  for (const segment of segments) {
    node = node?.children.get(segment)
  }

  details.querySelector(':scope > ul')?.remove()
  if (node?.children.size) {
    details.insertAdjacentHTML('beforeend', renderFileTreeNodes(node.children, false, segments.length))
  }
}

// `toggle` doesn't bubble, so listen in the capture phase.
elements.filesOutput.addEventListener(
  'toggle',
  async (event) => {
    const relativeDir = event.target.getAttribute?.('data-dir-path')
    if (relativeDir === null || relativeDir === undefined) {
      return
    }

    if (!event.target.open) {
      state.fileOpenDirs.delete(relativeDir)
      return
    }

    state.fileOpenDirs.add(relativeDir)
    if (state.fileListing?.loadedDirs.has(relativeDir) || !state.fileBrowserProject) {
      return
    }

    try {
      const requestToken = nextRequestToken('files')
      if (await loadFileDirectory(state.fileBrowserProject, relativeDir, requestToken)) {
        fillOpenedFolder(event.target, relativeDir)
      }
    } catch (error) {
      elements.filesOutput.textContent = `Could not load files: ${String(error.message)}`
    }
  },
  true
)

// A reload overtaken by a newer one waits for it: whoever called finds the new list on screen.
let latestBranchList
function refreshBranchList(projectPath) {
  return (latestBranchList = loadBranchList(projectPath))
}

async function loadBranchList(projectPath) {
  if (!projectPath) {
    elements.branchSelect.innerHTML = ''
    elements.switchBranchButton.disabled = true
    state.currentBranch = null
    state.localBranches = []
    renderSyncScopeNote()
    state.analysis = null
    renderMergeBranchSelect()
    renderAnalysisList()
    renderView(null)
    setBranchStatus('Load a project to manage branches.', 'idle')
    return
  }

  const requestToken = nextRequestToken('branches')
  setBranchStatus('Loading branches...', 'idle')

  try {
    const [branchSnapshot, analysis] = await Promise.all([
      api.listBranches(projectPath),
      api.analysisInfo(projectPath).catch(() => null) // the list stays empty; the main process still guards every command
    ])
    if (!isLatestRequestToken('branches', requestToken)) {
      return latestBranchList
    }

    const branchNames = Array.isArray(branchSnapshot.branches) ? branchSnapshot.branches : []
    state.currentBranch = branchSnapshot.currentBranch || null
    state.detachedHead = Boolean(branchSnapshot.detachedHead)
    state.localBranches = branchNames
    renderSyncScopeNote()
    state.analysis = analysis
    renderMergeBranchSelect()
    renderAnalysisList()
    // A folder that is no repository has nothing to tell apart; for any other, no answer means "cannot tell".
    renderView(state.rootProjectClassification === 'unknown' ? null : analysis ?? { failed: true })
    elements.branchSelect.innerHTML = ''

    if (branchNames.length === 0) {
      const emptyOption = document.createElement('option')
      emptyOption.value = ''
      emptyOption.textContent = '(no local branches)'
      elements.branchSelect.appendChild(emptyOption)
      elements.switchBranchButton.disabled = true
      setBranchStatus('No local branches found.', 'error')
      return
    }

    const offered = branchesToOffer(branchNames, analysis)
    for (const branchName of offered) {
      const option = document.createElement('option')
      option.value = branchName
      option.textContent = branchName
      elements.branchSelect.appendChild(option)
    }

    const currentBranch = branchSnapshot.currentBranch?.trim()
    if (currentBranch && branchNames.includes(currentBranch)) {
      if (offered.includes(currentBranch)) elements.branchSelect.value = currentBranch
      setBranchStatus(`Current branch: ${displayName(currentBranch)}`, 'success')
    } else if (branchSnapshot.detachedHead) {
      setBranchStatus('Detached HEAD detected. Choose a branch to switch.', 'error')
    } else {
      setBranchStatus('Choose a branch to switch.', 'idle')
    }

    elements.switchBranchButton.disabled = false
    renderMergeBanner()
    if (analysis?.inAnalysisFolder || offered.length === 0) elements.switchBranchButton.disabled = true
  } catch (error) {
    if (!isLatestRequestToken('branches', requestToken)) {
      return
    }

    state.currentBranch = null
    state.localBranches = []
    renderSyncScopeNote()
    state.analysis = null
    renderAnalysisList()
    renderView(state.rootProjectClassification === 'unknown' ? null : { failed: true })
    elements.branchSelect.innerHTML = ''
    const fallbackOption = document.createElement('option')
    fallbackOption.value = ''
    fallbackOption.textContent = '(branch list unavailable)'
    elements.branchSelect.appendChild(fallbackOption)
    elements.switchBranchButton.disabled = true
    setBranchStatus('Could not load branches.', 'error')
    elements.commandOutput.textContent = String(error.message)
  }
}

const latestWorkingTreeRefresh = createRefreshQueue()

function refreshWorkingTreeStatus(projectPath, options) {
  // Taken now, not when the look starts: whatever is still on its way is out of date from this moment.
  const requestToken = nextRequestToken('workingTree')
  return latestWorkingTreeRefresh(projectPath ?? '', () => loadWorkingTreeStatus(projectPath, requestToken, options))
}

async function loadWorkingTreeStatus(
  projectPath,
  requestToken,
  { preserveSelection = true, includeCommandOutputOnFailure = true } = {}
) {
  // Another project was asked for while this one waited its turn.
  if (!isLatestRequestToken('workingTree', requestToken)) {
    return null
  }

  if (!projectPath) {
    state.workingTreeSnapshot = null
    renderMergeBanner()
    state.selectedChangedPaths = new Set()
    state.hasExplicitChangedSelection = false
    renderChangedFilesSelection()
    renderProjectHealth()
    updateSaveButtonState()
    return null
  }

  elements.changedFilesOutput.innerHTML = loadingPanelHtml('Scanning for changed files…')

  try {
    const snapshot = await api.getWorkingTreeStatus(projectPath)
    if (!isLatestRequestToken('workingTree', requestToken)) {
      return snapshot
    }

    state.workingTreeSnapshot = snapshot
    renderServerState(state.projectHealthSnapshot)
    renderMergeBanner()
    syncSelectedChangedPaths(snapshot.files ?? [], preserveSelection)
    renderChangedFilesSelection()
    renderProjectHealth()
    updateSaveButtonState()
    return snapshot
  } catch (error) {
    if (!isLatestRequestToken('workingTree', requestToken)) {
      return null
    }

    state.workingTreeSnapshot = null
    renderMergeBanner()
    state.selectedChangedPaths = new Set()
    state.hasExplicitChangedSelection = false
    renderChangedFilesSelection()
    // After the redraw, which would otherwise replace it.
    elements.changedFilesOutput.textContent = `Could not look for changes: ${String(error.message)}`
    renderProjectHealth()
    updateSaveButtonState()

    if (includeCommandOutputOnFailure) {
      elements.commandOutput.textContent = String(error.message)
    }

    return null
  }
}

function clearCompare() {
  elements.timeMachineCompareOutput.hidden = true
  elements.timeMachineCompareOutput.innerHTML = ''
}

function clearTimeMachine() {
  clearCompare()
  state.timeMachineCommits = []
  state.timeMachineLimit = 50
  state.timeMachineSelectedHash = null
  state.timeMachineDetails = null
  state.timeMachineProjectPath = null
  elements.timeMachineDetail.hidden = true
  elements.timeMachineActionOutput.hidden = true
  elements.timeMachineBranchName.value = ''
  elements.verifyOutput.hidden = true // a previous project's integrity result must not linger
  renderTimeMachineHistory()
}

async function refreshTimeMachineHistory(projectPath) {
  if (!projectPath) {
    clearTimeMachine()
    return
  }

  if (projectPath !== state.timeMachineProjectPath) {
    state.timeMachineLimit = 50
    state.timeMachineSelectedHash = null
    state.timeMachineDetails = null
    elements.timeMachineDetail.hidden = true
    elements.timeMachineActionOutput.hidden = true
    elements.timeMachineBranchName.value = ''
    state.timeMachineProjectPath = projectPath
  }

  const requestToken = nextRequestToken('timeMachineHistory')
  elements.timeMachineHistoryOutput.innerHTML = loadingPanelHtml('Loading history…')

  try {
    const history = await api.listRecentCommits(projectPath, { limit: state.timeMachineLimit })
    if (!isLatestRequestToken('timeMachineHistory', requestToken)) {
      return
    }

    state.timeMachineCommits = history.commits ?? []
    renderTimeMachineHistory()
  } catch (error) {
    if (!isLatestRequestToken('timeMachineHistory', requestToken)) {
      return
    }

    state.timeMachineCommits = []
    elements.timeMachineHistoryOutput.textContent = `Could not load history: ${error.message}`
    elements.timeMachineLoadMoreButton.disabled = true
  }
}

function renderTimeMachineHistory() {
  const commits = state.timeMachineCommits

  if (!commits.length) {
    elements.timeMachineHistoryOutput.textContent = 'No saves found in this project yet.'
    elements.timeMachineLoadMoreButton.disabled = true
    return
  }

  elements.timeMachineLoadMoreButton.disabled = false

  const rows = commits
    .map((entry) => {
      const age = formatAge(Math.max(0, Date.now() - Number(entry.timestamp) * 1000))
      const date = new Date(Number(entry.timestamp) * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
      const hash = entry.commitHash || 'unknown'
      const subject = entry.subject || '(no subject)'
      const author = entry.author || 'Unknown'
      const isSelected = hash === state.timeMachineSelectedHash

      return (
        `<li class="tm-commit-item${isSelected ? ' tm-commit-item-selected' : ''}" ` +
        `data-hash="${escapeHtml(hash)}" role="button" tabindex="0" ` +
        `aria-pressed="${isSelected ? 'true' : 'false'}">` +
        '<div class="history-item-head">' +
        `<span class="history-age" title="Save ID: ${escapeHtml(hash)}">${escapeHtml(age)} · ${escapeHtml(date)}</span>` +
        '</div>' +
        `<div class="history-subject">${isRunCommit(subject) ? '<span class="run-chip">recorded run</span> ' : ''}` +
        `${escapeHtml(historyText(subject.replace('[DATALAD RUNCMD] ', '')))}</div>` +
        (entry.tags?.length
          ? `<div class="history-tags">${entry.tags.map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`).join('')}</div>`
          : '') +
        `<div class="history-author">${escapeHtml(author)}</div>` +
        '</li>'
      )
    })
    .join('')

  elements.timeMachineHistoryOutput.innerHTML = `<ul class="tm-history-list">${rows}</ul>`
}

async function loadTimeMachineDetail(commitHash, file = null) {
  clearCompare()
  state.timeMachineFile = file
  state.timeMachineSelectedHash = commitHash
  state.timeMachineDetails = null
  renderTimeMachineHistory()

  elements.timeMachineDetail.hidden = false
  elements.timeMachineDetailOutput.innerHTML = loadingPanelHtml('Loading save details…')
  elements.timeMachineActionOutput.hidden = true

  const projectPath = state.timeMachineProjectPath
  if (!projectPath) {
    return
  }

  const requestToken = nextRequestToken('timeMachineDetail')

  try {
    const details = await api.getCommitDetails(projectPath, commitHash)
    if (!isLatestRequestToken('timeMachineDetail', requestToken)) {
      return
    }

    state.timeMachineDetails = details
    renderTimeMachineDetail()
  } catch (error) {
    if (!isLatestRequestToken('timeMachineDetail', requestToken)) {
      return
    }

    elements.timeMachineDetailOutput.textContent = `Could not load save details: ${error.message}`
  }
}

function renderTimeMachineDetail() {
  const details = state.timeMachineDetails
  if (!details) {
    return
  }

  const date = details.timestamp
    ? new Date(details.timestamp * 1000).toLocaleString()
    : 'Unknown date'

  const statHtml = details.stat
    ? `<pre class="panel panel-code tm-stat-block">${escapeHtml(details.stat)}</pre>`
    : ''

  const bodyText = messageBody(details.message)
  const run = parseRunRecord(details.message)
  const runHtml = !run
    ? ''
    : run.sidecar
      ? '<div class="tm-run-record"><h4>Produced by a recorded command</h4><p class="hint-inline">The command is stored in the project\'s .datalad/runinfo folder.</p></div>'
      : '<div class="tm-run-record"><h4>Produced by a recorded command</h4>' +
        `<pre class="panel panel-code">${escapeHtml(displayCommand(run.cmd))}</pre>` +
        `<p class="hint-inline">Ran in <code>${escapeHtml(run.pwd)}</code>` +
        (run.exit === null ? '' : `, exit code ${run.exit}`) + '.</p>' +
        (run.inputs.length ? `<p class="hint-inline">Inputs: ${run.inputs.map((p) => `<code>${escapeHtml(p)}</code>`).join(', ')}</p>` : '') +
        (run.outputs.length ? `<p class="hint-inline">Outputs: ${run.outputs.map((p) => `<code>${escapeHtml(p)}</code>`).join(', ')}</p>` : '') +
        '</div>'

  const note = originNote(state.timeMachineFile, Boolean(run))
  const noteHtml = note ? `<p class="tm-detail-body">${escapeHtml(note)}</p>` : ''
  const entry = state.timeMachineCommits.find((commit) => commit.commitHash === state.timeMachineSelectedHash)
  const citationHtml = (entry?.tags ?? [])
    .map((version) => {
      const projectPath = state.timeMachineProjectPath
      const title = projectTitleForPath(projectPath) || projectNameFromPath(projectPath)
      const line = citationText({ title, version, saveId: entry.commitHash, timestamp: entry.timestamp })
      return `<p class="tm-citation">${escapeHtml(line)}</p>` +
        '<button type="button" class="button button-ghost button-inline tm-copy-citation">Copy citation text</button>'
    })
    .join('')

  // A run commit's body is the raw record block: shown above as runHtml instead.
  const bodyHtml =
    !run && bodyText
      ? `<p class="tm-detail-body">${escapeHtml(bodyText)}</p>`
      : ''

  const changedFiles = details.changedFiles ?? []
  const visibleRestoreFiles = changedFiles.slice(0, TM_RESTORE_FILES_RENDER_LIMIT)
  const restoreTruncationNote =
    changedFiles.length > TM_RESTORE_FILES_RENDER_LIMIT
      ? `<p class="hint-inline">Showing the first ${TM_RESTORE_FILES_RENDER_LIMIT} of ${changedFiles.length} files in this save point.</p>`
      : ''
  const restoreFilesHtml = visibleRestoreFiles.length
    ? '<div class="tm-restore-files">' +
      '<h4 class="tm-restore-files-title">Files in this save point</h4>' +
      '<p class="hint-inline"><strong>Undo this change</strong> brings the file back as it was just before this save point. <strong>Use this version</strong> brings it back as it was right after this save point. Your other files stay untouched; use Save afterwards to keep the result.</p>' +
      restoreTruncationNote +
      `<ul class="changed-files-list">${visibleRestoreFiles
        .map(
          (filePath) =>
            '<li class="changed-file-item">' +
            `<span class="changed-file-path" title="${escapeHtml(filePath)}">${escapeHtml(filePath)}</span>` +
            '<span class="changed-file-actions">' +
            (details.parentHash
              ? `<button type="button" class="button button-ghost button-inline tm-restore-file-button" data-restore-from="before" data-restore-path="${escapeHtml(filePath)}">Undo this change</button>`
              : '') +
            `<button type="button" class="button button-ghost button-inline tm-restore-file-button" data-restore-from="after" data-restore-path="${escapeHtml(filePath)}">Use this version</button></span>` +
            '</li>'
        )
        .join('')}</ul>` +
      '</div>'
    : ''

  elements.timeMachineDetailOutput.innerHTML =
    '<div class="tm-detail-meta">' +
    `<span class="tm-detail-date" title="Save ID: ${escapeHtml(details.commitHash ?? '')}">${escapeHtml(date)}</span>` +
    `<span class="tm-detail-author">${escapeHtml(details.author ?? '')}</span>` +
    '</div>' +
    noteHtml +
    citationHtml +
    `<p class="tm-detail-subject">${escapeHtml(historyText((details.subject ?? '').replace('[DATALAD RUNCMD] ', '')))}</p>` +
    bodyHtml +
    runHtml +
    statHtml +
    restoreFilesHtml

  if (!elements.timeMachineBranchName.value) {
    const dateStr = details.timestamp
      ? new Date(details.timestamp * 1000).toISOString().slice(0, 10)
      : 'unknown'
    elements.timeMachineBranchName.placeholder = `restore/${dateStr}`
  }
}

async function revealPath(targetPath) {
  try {
    await api.revealPath(targetPath)
    setLastActionState('Opened in file manager.', 'success')
  } catch (error) {
    setLastActionState('Could not open file manager path.', 'error')
    elements.commandOutput.textContent = String(error.message)
  }
}

function renderCurrentFileBrowser() {
  if (!state.fileListing) {
    elements.filesOutput.textContent = 'Select or detect a project to load files.'
    return
  }

  const query = elements.filesSearchInput.value.trim().toLowerCase()
  elements.filesOutput.innerHTML = renderFileListing(state.fileListing, query)
}

function wireFolderPicker(button, input, options) {
  button.addEventListener('click', async () => {
    if (options.beforePick?.(input)) return
    let selectedPath = null
    try {
      selectedPath = await api.pickDirectory({
        title: options.title,
        defaultPath: input.value.trim(),
        purpose: options.purpose
      })
    } catch (error) {
      setLastActionState('Could not open folder picker.', 'error')
      elements.commandOutput.textContent = String(error.message ?? error)
      return
    }

    if (!selectedPath) {
      setLastActionState('Folder selection canceled.', 'idle')
      return
    }

    input.value = selectedPath
    if (options.mirrorTo) {
      options.mirrorTo.value = selectedPath
    }

    if (options.setAsCurrentProject) {
      // Route through detectProjectType rather than setting the header
      // directly: it awaits adapter:detectProject first, which is what
      // authorizes this path in main.js. Any header/refresh calls fired
      // before that resolves hit unauthorized-root errors (getLastCommit,
      // getProjectHealth, etc.) since a fresh folder pick was never granted
      // access yet.
      await detectProjectType(selectedPath)
    }

    if (options.onSelected) {
      await options.onSelected(selectedPath)
    }

    setLastActionState('Folder selected.', 'success')
  })
}

async function seedWorkspacePath() {
  try {
    const workspaceRoot = await api.getWorkspaceRoot()
    // Suggests a starting point for the "Open Project" field only. The
    // active project (commandProjectPath) is seeded from the most recently
    // used project instead, since cwd has no relation to a real project
    // for anyone running the packaged app.
    elements.projectPath.value = workspaceRoot
  } catch {
    // Ignore if workspace path is unavailable.
  }
}

// Silent, no-UI probe of a not-yet-a-project folder — used only to decide
// `force: true` before calling createProject on a non-empty target. What
// actually gets nested afterward is decided automatically by
// detectAndMaybeNestBids once the folder is a real project, not by this.
async function checkCreateProjectBidsCandidate(folderPath) {
  if (!folderPath) {
    return
  }

  try {
    state.createProjectBidsCandidate = await api.inspectBidsCandidate(folderPath)
  } catch {
    // Best-effort only — never block the Create Project flow over this.
  }
}

function renderEnvironment(diagnostics) {
  const report = diagnostics.report
  const checksHtml = report.checks
    .map((check) => {
      const status = check.status === 'ok' ? 'OK' : 'MISSING'
      const details = check.version || check.details || 'No details'
      return `<li><strong>${escapeHtml(check.label)}:</strong> ${escapeHtml(status)} - ${escapeHtml(details)}</li>`
    })
    .join('')

  const stepsHtml = report.recoverySteps.length
    ? `<ol>${report.recoverySteps
        .map((step) => `<li>${escapeHtml(step)}</li>`)
        .join('')}</ol>`
    : '<p>No recovery steps needed.</p>'

  const bodyHtml =
    `<p><strong>${escapeHtml(report.headline)}</strong></p>` +
    `<p>${escapeHtml(report.summary)}</p>` +
    `<ul>${checksHtml}</ul>` +
    stepsHtml

  return renderDismissibleEnvironmentOutput(bodyHtml)
}

function setCreateProjectOutputTone(tone) {
  elements.createProjectOutput.classList.toggle('panel-warning', tone === 'warning')
}

function renderEnvironmentError(error) {
  const message = error?.message ? String(error.message) : String(error)
  return renderDismissibleEnvironmentOutput(`<p>${escapeHtml(message)}</p>`, 'Setup check failed')
}

function renderDismissibleEnvironmentOutput(bodyHtml, label = 'Setup status') {
  return (
    '<div class="environment-output-head">' +
    `<strong>${escapeHtml(label)}</strong>` +
    '<button type="button" class="button button-ghost button-inline" data-close-environment-output>Close</button>' +
    '</div>' +
    `<div class="environment-output-body">${bodyHtml}</div>`
  )
}

function syncSelectedChangedPaths(files, preserveSelection) {
  const { selected, explicit } = reconcileSelection({
    files,
    selected: state.selectedChangedPaths,
    explicit: state.hasExplicitChangedSelection,
    preserve: preserveSelection
  })
  state.selectedChangedPaths = selected
  state.hasExplicitChangedSelection = explicit
}

function renderChangedFileItem(entry, isNested = false) {
  const checked = state.selectedChangedPaths.has(entry.path) ? ' checked' : ''
  const submoduleBadge = entry.isSubmodule ? '<span class="status-chip">subdataset</span>' : ''
  const nestedFiles = entry.isSubmodule ? entry.nestedFiles ?? [] : []
  const nestedList = nestedFiles.length
    ? `<ul class="changed-files-list changed-files-list-nested">${nestedFiles
        .map((nestedEntry) => renderChangedFileItem(nestedEntry, true))
        .join('')}</ul>`
    : ''

  // Discard returns a file to the last save point, so it only makes sense for
  // tracked top-level files: untracked files have no saved version to go back
  // to, and nested subdataset files belong to a different repository.
  const canDiscard =
    !isNested && !entry.isSubmodule && entry.status !== 'untracked' && !entry.conflicted
  const discardButton = canDiscard
    ? `<button type="button" class="button button-ghost button-inline discard-file-button" data-discard-path="${escapeHtml(entry.path)}" title="Throw away changes and return this file to the last save point">Discard</button>`
    : ''

  // Show changes: top-level, non-conflicted files only (nested files belong to another repository).
  const canDiff = !isNested && !entry.isSubmodule && !entry.conflicted
  const open = state.openDiffs.has(entry.path)
  const diffButton = canDiff
    ? `<button type="button" class="button button-ghost button-inline show-diff-button" data-diff-path="${escapeHtml(entry.path)}" aria-label="Changes in ${escapeHtml(entry.path)}" aria-expanded="${open}">${open ? 'Hide changes' : 'Show changes'}</button>`
    : ''
  const diffContainer = canDiff
    ? `<div class="file-diff" data-diff-container="${escapeHtml(entry.path)}"${open ? '' : ' hidden'}>${open ? state.openDiffs.get(entry.path) : ''}</div>`
    : ''

  return (
    '<li class="changed-file-item">' +
    `<label class="changed-file-label">` +
    `<input type="checkbox" class="changed-file-toggle" data-changed-path="${escapeHtml(entry.path)}"${checked} />` +
    `<span class="changed-file-path" title="${escapeHtml(entry.path)}">${escapeHtml(entry.path)}</span>` +
    '</label>' +
    `<span class="changed-file-actions">${renderGitStatusBadge(entry.conflicted ? 'conflict' : entry.status)}${submoduleBadge}${diffButton}${discardButton}</span>` +
    diffContainer +
    nestedList +
    '</li>'
  )
}

const CHANGED_FILES_RENDER_LIMIT = 300
const TM_RESTORE_FILES_RENDER_LIMIT = 100

function renderChangedFilesSelection() {
  // Not readProjectPath(): drawing a list is not an action, and says nothing to the person.
  resetDiffsOnProjectChange(elements.commandProjectPath.value.trim() || null)
  const files = state.workingTreeSnapshot?.files ?? []
  if (files.length === 0) {
    elements.changedFilesOutput.textContent = 'No changed files detected.'
    state.openDiffs.clear()
    state.openDiffLines.clear()
    elements.changedFilesSelectAllButton.disabled = true
    elements.changedFilesSelectNoneButton.disabled = true
    return
  }

  // Rendering thousands of checkboxes (a freshly converted BIDS/PRISM
  // dataset can easily have 5000+ changed files) is real DOM/layout cost
  // for no practical benefit — nobody reviews that many rows one by one.
  // Select All/None still act on the full snapshot regardless of what's
  // rendered here, so capping the list is safe.
  const visibleFiles = files.slice(0, CHANGED_FILES_RENDER_LIMIT)
  const list = visibleFiles.map((entry) => renderChangedFileItem(entry)).join('')
  const truncationNote =
    files.length > CHANGED_FILES_RENDER_LIMIT
      ? `<p class="hint-inline">Showing the first ${CHANGED_FILES_RENDER_LIMIT} of ${files.length} changed files. ` +
        '"All" still selects every changed file for Save, not just the ones shown here.</p>'
      : ''

  elements.changedFilesOutput.innerHTML = truncationNote + `<ul class="changed-files-list">${list}</ul>`
  elements.changedFilesSelectAllButton.disabled = false
  elements.changedFilesSelectNoneButton.disabled = false
  syncChangedFileChecks()
  void refreshOpenDiffs()
}

// A ticked folder is saved with everything in it, so its files show as ticked too (and cannot be unticked alone).
function syncChangedFileChecks() {
  const selected = [...state.selectedChangedPaths]
  for (const box of elements.changedFilesOutput.querySelectorAll('[data-changed-path]')) {
    const path = box.dataset.changedPath
    const covered = selected.some((folder) => path.startsWith(`${folder}/`))
    box.checked = covered || state.selectedChangedPaths.has(path)
    box.disabled = covered
    box.title = covered ? 'Saved with its folder. Untick the folder to choose single files.' : ''
  }
}

// Fills one diff container (Home row or History compare entry). Never throws: errors are shown in the container.
async function loadDiffInto(container, { projectPath, path, against, maxLines = DIFF_DEFAULT_LINES, quiet = false }) {
  container.hidden = false
  if (!quiet) {
    container.innerHTML = loadingPanelHtml('Loading changes…')
  }
  try {
    const diff = await api.getFileDiff(projectPath, { path, against, maxLines })
    container.innerHTML = renderDiffHtml(diff, { path, requestedMax: maxLines })
  } catch (error) {
    container.innerHTML = `<p class="hint-inline hint-inline-warning">${escapeHtml(friendlyIpcError(error))}</p>`
  }
  return container.innerHTML
}

function homeDiffContainer(path) {
  return [...elements.changedFilesOutput.querySelectorAll('[data-diff-container]')].find((node) => node.dataset.diffContainer === path)
}

// Open diffs belong to the project they were opened in.
function resetDiffsOnProjectChange(projectPath) {
  if (state.openDiffsProject === projectPath) {
    return false
  }
  state.openDiffs.clear()
  state.openDiffLines.clear()
  state.openDiffsProject = projectPath
  return true
}

// The list is rebuilt whenever status refreshes, so remembered diffs are re-attached and then reloaded.
// A newer refresh, a project switch, or a Hide click while a diff is loading must win over the late response.
async function refreshOpenDiffs() {
  const projectPath = readProjectPath()
  if (resetDiffsOnProjectChange(projectPath)) {
    return
  }
  // A selection change re-renders the same snapshot: the remembered diffs are already current.
  if (state.diffsLoadedForSnapshot === state.workingTreeSnapshot) {
    return
  }
  state.diffsLoadedForSnapshot = state.workingTreeSnapshot
  const generation = ++state.diffRefreshGeneration
  const changed = new Set((state.workingTreeSnapshot?.files ?? []).map((entry) => entry.path))
  for (const path of [...state.openDiffs.keys()]) {
    const container = homeDiffContainer(path)
    if (!changed.has(path) || !container || !projectPath) {
      state.openDiffs.delete(path)
      continue
    }
    const html = await loadDiffInto(container, {
      projectPath,
      path,
      against: 'HEAD',
      maxLines: state.openDiffLines.get(path) ?? DIFF_DEFAULT_LINES,
      quiet: true // keep what is shown (and the scroll position) until the new diff arrives
    })
    if (generation !== state.diffRefreshGeneration || readProjectPath() !== projectPath) {
      return
    }
    if (state.openDiffs.has(path)) {
      state.openDiffs.set(path, html)
    }
  }
}

function gatherSavePaths() {
  return [...state.selectedChangedPaths]
}

function updateSaveButtonState() {
  const SAVE_BUTTON_TITLE = 'Save the current state of your files with a message. Works fully offline.' // local: this runs at load, before later top-level consts exist
  const snapshot = state.workingTreeSnapshot
  const prismMode = state.rootProjectPrism ? (state.rootProjectPrism.kind === 'bids' ? 'bids' : state.rootProjectPrism.introducesPrism ? 'conversion' : 'gated') : undefined

  const gating = computeSaveGating({
    hasMessage: Boolean(elements.message.value.trim()),
    hasSelection: gatherSavePaths().length > 0,
    hasConflicts: Boolean(snapshot?.conflictCount),
    mergeInProgress: Boolean(snapshot?.mergeInProgress),
    hasChanges: Boolean(snapshot && !snapshot.clean),
    statusKnown: Boolean(snapshot),
    hasIdentity: !shouldBlockForIdentity('save', state.gitIdentity),
    prismMode
  })

  // is-busy: a Save in flight stays blocked, whatever redraws the button meanwhile.
  elements.saveProjectButton.disabled = gating.disabled || state.switching || Boolean(state.pendingView) || elements.saveProjectButton.classList.contains('is-busy')
  elements.saveProjectButton.title = gating.disabled ? gating.guidance.text : SAVE_BUTTON_TITLE
  elements.saveProjectButton.hidden = Boolean(snapshot?.mergeInProgress)
  // The label says what the button does: BIDS/PRISM data is checked first, and with a server it is sent too.
  const kind = projectKind({ isBids: state.rootProjectIsBids, prism: state.rootProjectPrism })
  const labels = saveButtonLabels({ kind: kind === 'flat' ? null : kind, hasRemote: Boolean(remoteNameForProject(state.projectHealthSnapshot, elements.commandProjectPath.value.trim())) })
  if (elements.saveProjectButton.classList.contains('is-busy')) elements.saveProjectButton.dataset.idleLabel = labels.main
  else if (elements.saveProjectButton.textContent !== labels.main) elements.saveProjectButton.textContent = labels.main
  elements.saveLocalButton.hidden = !labels.secondary || elements.saveProjectButton.hidden
  if (labels.secondary) elements.saveLocalButton.textContent = labels.secondary
  elements.saveLocalButton.disabled = elements.saveProjectButton.disabled
  elements.saveLocalButton.title = elements.saveProjectButton.title
  renderSaveValidity() // "files changed since the check" follows every status refresh
  const nudge = vagueMessageNudge(elements.message.value)
  elements.messageNudge.hidden = !nudge
  elements.messageNudge.textContent = nudge
  elements.saveGuidance.textContent = gating.guidance.text
  elements.saveGuidance.classList.toggle('hint-inline-warning', gating.guidance.warning)

  // The Run & record form follows the same status: a change appearing meanwhile disables Run.
  syncRunForm()
  updateRunGating()

  // PRISM and BIDS projects are saved as a whole, whatever is ticked: offer no choice, and describe all of it.
  const savesEverything = Boolean(prismMode)
  elements.savePanel.classList.toggle('saves-everything', savesEverything)
  elements.changedFilesHint.classList.toggle('save-tip', !savesEverything) // not a tip then: it says what Save does
  elements.changedFilesHint.textContent = savesEverything ? 'All changes will be saved together.' : 'Choose which changed files this save should include.'
  const selectedFiles = savesEverything ? (snapshot?.files ?? []) : (snapshot?.files ?? []).filter((entry) => state.selectedChangedPaths.has(entry.path))
  const suggestion = suggestMessage(selectedFiles)
  elements.message.placeholder = suggestion ? `For example: ${suggestion}` : 'Describe what you changed'
  elements.useSuggestionButton.hidden = !suggestion || Boolean(snapshot?.mergeInProgress) || Boolean(elements.message.value.trim())
  elements.useSuggestionButton.dataset.suggestion = suggestion
  elements.useSuggestionButton.setAttribute('aria-label', `Use suggestion: ${suggestion}`)
}

elements.useSuggestionButton.addEventListener('click', () => {
  elements.message.value = elements.useSuggestionButton.dataset.suggestion ?? ''
  elements.message.dispatchEvent(new Event('input'))
  elements.message.focus()
})

function renderMergeBranchSelect() {
  const candidates = branchesToOffer(mergeCandidates(state.localBranches, state.currentBranch), state.analysis)
  const chosen = mergeSelection(candidates, elements.mergeBranchSelect.value)
  elements.mergeBranchSelect.innerHTML = candidates.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('')
  elements.mergeBranchSelect.value = chosen
  elements.mergeBranchButton.disabled = candidates.length === 0
  elements.mergeBranchSelect.disabled = Boolean(state.analysis?.inAnalysisFolder)
}

function renderMergeBanner() {
  const model = rawDataBanner(mergeBannerModel(state.workingTreeSnapshot, state.currentBranch), state.workingTreeSnapshot, state.analysis)
  elements.mergeBanner.hidden = !model.visible
  state.saveTabNeeds.mergeInProgress = model.visible
  updateSaveTabMarker()
  if (!model.visible) {
    return
  }
  elements.mergeBannerTitle.textContent = model.title
  elements.mergeSummary.textContent = model.summary
  elements.mergeFinishButton.disabled = !model.canFinish
  elements.mergeConflictList.innerHTML = model.conflicts
    .map((file) => {
      const choice = (side, label) =>
        `<button type="button" class="button button-ghost button-inline" data-side="${side}" data-path="${escapeHtml(file.path)}">${escapeHtml(label)}</button>`
      const buttons = model.rawOnly
        ? [choice('theirs', file.theirsLabel)]
        : [choice('ours', file.oursLabel), choice('theirs', file.theirsLabel), choice('manual', 'I fixed it myself')]
      return `<li><span>${escapeHtml(file.path)}</span> ${buttons.join(' ')}</li>`
    })
    .join('')
}

async function ensureBranchActionSafety(projectPath, actionDescription) {
  const snapshot = await refreshWorkingTreeStatus(projectPath)
  if (!snapshot) {
    return false
  }

  if (snapshot.mergeInProgress) {
    setBranchStatus('Finish or cancel the current merge first.', 'error')
    setLastActionState('Finish or cancel the current merge first.', 'error')
    return false
  }

  if (snapshot.conflictCount > 0) {
    setBranchStatus('Resolve conflicts before changing branches.', 'error')
    setLastActionState('Resolve conflicts before branch actions.', 'error')
    elements.commandOutput.textContent = 'Branch action blocked because merge conflicts are present.'
    return false
  }

  if (snapshot.clean) {
    return true
  }

  const confirmText =
    `You have ${snapshot.totalChanged} unsaved file changes. ` +
    `It may be safer to save before you ${actionDescription}. Continue anyway?`

  const shouldProceed = window.confirm(confirmText)
  if (!shouldProceed) {
    setBranchStatus('Branch action canceled. Save work first, then retry.', 'idle')
    setLastActionState('Branch action canceled.', 'idle')
    return false
  }

  return true
}

async function buildSaveSummary(projectPath, savedPaths) {
  try {
    const commitMeta = await api.getLastCommit(projectPath)
    if (!commitMeta?.hasCommit) {
      return null
    }

    const fileSummary = savedPaths.length > 0 ? `${savedPaths.length} selected file(s)` : 'full dataset scope'
    const hashSummary = commitMeta.commitHash ? ` ${commitMeta.commitHash}` : ''
    return `Saved ${fileSummary}. Latest save:${hashSummary}.`
  } catch {
    return null
  }
}

function renderCommandResult(result, summary = null) {
  const statusLine = buildWorkflowStatusLine(result)
  const warningCount = result.warnings?.length ?? 0
  const statusToneClass = result.cancelled ? 'result-status-warning' : result.ok ? 'result-status-ok' : 'result-status-error'
  const statusMarker = result.cancelled ? '!' : result.ok ? 'OK' : 'X'
  const statusMarkerLabel = result.cancelled ? 'Stopped' : result.ok ? 'Success' : 'Error'

  let html =
    `<p class="result-status ${statusToneClass}">` +
    `<span class="result-status-marker" aria-hidden="true">${statusMarker}</span>` +
    `<span class="sr-only">${escapeHtml(statusMarkerLabel)}:</span>` +
    `<strong>${escapeHtml(statusLine)}</strong>` +
    '</p>'

  if (result.command && result.args) {
    html += `<p class="cmd-preview"><code>${escapeHtml(buildCroppedCmdLine(result.command, result.args))}</code></p>`
  }

  if (typeof result.durationMs === 'number') {
    html += `<p class="cmd-duration${result.durationMs >= 5000 ? ' cmd-duration-slow' : ''}">${escapeHtml(
      formatDurationLine(result.durationMs, result.cancelled)
    )}</p>`
  }

  if (summary) {
    html += `<p>${escapeHtml(summary)}</p>`
  }

  if (warningCount > 0) {
    html +=
      '<p class="result-warning-title"><span class="result-warning-marker" aria-hidden="true">!</span><strong>Advisories</strong> (non-fatal):</p>' +
      `<ul>${result.warnings
        .map((warning) => {
          const actionHint = warning.actionHint ? ` (Tip: ${escapeHtml(warning.actionHint)})` : ''
          return `<li>${escapeHtml(warning.message)}${actionHint}</li>`
        })
        .join('')}</ul>`
  }

  if (shouldShowUserErrorMessage(result)) {
    html += `<p>${escapeHtml(result.userError.message)}</p>`
    if (Array.isArray(result.userError.items) && result.userError.items.length > 0) {
      html += `<ul>${result.userError.items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`
    }
    if (result.userError.code === 'PRISM_VALIDATOR_MISSING') {
      html += '<p><button type="button" class="button button-ghost button-inline" data-open-setup>Open Setup</button></p>'
    }
  }

  html +=
    '<details>' +
    '<summary>Raw command result</summary>' +
    `<pre class="panel panel-code panel-inline-code">${escapeHtml(JSON.stringify(buildRawResultPreview(result), null, 2))}</pre>` +
    '</details>'

  return html
}

const RAW_RESULT_ARRAY_LIMIT = 50
const RAW_RESULT_TEXT_LIMIT = 4000

// Same problem as buildCroppedCmdLine, one level down: a save across
// thousands of files duplicates that huge arg list into `result.args`, and
// stdout/stderr from a big datalad run can run to hundreds of KB — even
// collapsed behind <details>, stringifying and inserting all of that into
// the DOM is real work the renderer has to do on every command. Cap the
// array/text fields actually shown, without touching the result object
// used elsewhere for gating/rendering.
function buildRawResultPreview(result) {
  const preview = { ...result }

  if (Array.isArray(preview.args) && preview.args.length > RAW_RESULT_ARRAY_LIMIT) {
    preview.args = [
      ...preview.args.slice(0, RAW_RESULT_ARRAY_LIMIT),
      `… (+${preview.args.length - RAW_RESULT_ARRAY_LIMIT} more)`
    ]
  }

  for (const field of ['stdout', 'stderr']) {
    if (typeof preview[field] === 'string' && preview[field].length > RAW_RESULT_TEXT_LIMIT) {
      preview[field] =
        `${preview[field].slice(0, RAW_RESULT_TEXT_LIMIT)}\n… (truncated, ${preview[field].length} chars total)`
    }
  }

  return preview
}

function buildWorkflowStatusLine(result) {
  if (result.cancelled) {
    return 'Stopped by you. Nothing was rolled back - check the project status before continuing.'
  }

  if (!result.ok) {
    return 'Action could not be completed.'
  }

  if (result.commandName === 'cloneInstall') {
    return 'Project cloned successfully.'
  }

  if (result.commandName === 'createProject') {
    return 'New project created.'
  }

  if (result.commandName === 'save') {
    return 'Project changes saved.'
  }

  if (result.commandName === 'get') {
    return 'Requested data retrieval finished.'
  }

  if (result.commandName === 'unlock') {
    return 'File(s) unlocked for editing. Run Save afterward to put them back under DataLad tracking.'
  }

  if (result.commandName === 'update') {
    return 'Updates received.'
  }

  if (result.commandName === 'push') {
    if (result.notSent) return notSentText(result.notSent, { hasAnalyses: hasAnalyses() })
    return 'Send my saves finished.'
  }

  if (result.commandName === 'createBranch') {
    return 'Branch created and checked out.'
  }

  if (result.commandName === 'switchBranch') {
    return 'Branch switched.'
  }

  return 'Action finished.'
}

function actionLabel(commandName) {
  if (commandName === 'run') {
    return 'Run'
  }

  if (commandName === 'merge') {
    return 'Merge'
  }

  if (commandName === 'finishMerge') {
    return 'Finish Merge'
  }

  if (commandName === 'abortMerge') {
    return 'Cancel Merge'
  }

  if (commandName === 'cloneInstall') {
    return 'Clone'
  }

  if (commandName === 'createProject') {
    return 'Create Project'
  }

  if (commandName === 'save') {
    return 'Save'
  }

  if (commandName === 'get') {
    return 'Get Data'
  }

  if (commandName === 'update') {
    return 'Get updates'
  }

  if (commandName === 'push') {
    return 'Send my saves'
  }

  if (commandName === 'createBranch') {
    return 'Create Branch'
  }

  if (commandName === 'switchBranch') {
    return 'Switch Branch'
  }

  if (commandName === 'createBranchAt') {
    return 'Branch From Save Point'
  }

  if (commandName === 'restoreFileFromCommit') {
    return 'Restore File'
  }

  if (commandName === 'discardChanges') {
    return 'Discard Changes'
  }

  if (commandName === 'unlock') {
    return 'Unlock for Editing'
  }

  if (commandName === 'drop') {
    return 'Free Up Space'
  }

  if (commandName === 'createTag') {
    return 'Mark As Version'
  }

  if (commandName === 'addRemote') {
    return 'Add a Remote'
  }

  if (commandName === 'fetchRemote') {
    return 'Download from the Remote'
  }

  if (commandName === 'verify') {
    return 'Check Data Integrity'
  }

  if (commandName === 'pushTags') {
    return 'Send Versions'
  }

  return 'Action'
}

function friendlyProjectTypeLabel(classification) {
  if (classification === 'git') {
    return 'Git project'
  }

  if (classification === 'dataset') {
    return 'DataLad project'
  }

  if (classification === 'superdataset') {
    return 'DataLad project'
  }

  return 'Project type unknown'
}

function friendlyProjectSummary(classification) {
  if (classification === 'git') {
    return 'This folder is a regular Git project. DataLad-specific structure was not detected.'
  }

  if (classification === 'dataset') {
    return 'This folder is a DataLad project and is ready for DataLad actions.'
  }

  if (classification === 'superdataset') {
    return 'This is a DataLad project. Some of its folders are tracked on their own.'
  }

  return 'We could not determine the project type.'
}

function renderProjectCheckOutput(result) {
  const badgeClass = `badge-${result.classification}`
  const label = friendlyProjectTypeLabel(result.classification)
  const summary = friendlyProjectSummary(result.classification)
  const detailsReason = result.reason ?? 'No additional details provided.'
  const datasetSource = result.classificationSource?.dataset ?? 'n/a'
  const subdatasetSource = result.classificationSource?.subdatasets ?? 'n/a'

  const bidsBadgeHtml = result.isBids
    ? ` <span class="badge badge-bids">BIDS dataset</span>`
    : ''

  return (
    `<div><span class="badge ${badgeClass}">${escapeHtml(label)}</span>${bidsBadgeHtml}</div>` +
    `<div style="margin-top: 8px;">${escapeHtml(summary)}</div>` +
    (result.isBids ? `<div style="margin-top: 8px;">${escapeHtml(result.bidsReason)}</div>` : '') +
    '<details style="margin-top: 8px;">' +
    '<summary>Technical details</summary>' +
    `<div style="margin-top: 8px;">${escapeHtml(detailsReason)}</div>` +
    `<div style="margin-top: 8px; font-family: var(--mono); font-size: 0.78rem; color: var(--ink-soft);">` +
    `checks: dataset=${escapeHtml(datasetSource)} | linked-data=${escapeHtml(subdatasetSource)}` +
    '</div>' +
    '</details>'
  )
}

function setCurrentProjectHeader(projectPath, classification) {
  elements.currentProjectPath.textContent = projectPath || 'No project selected'
  elements.currentProjectIcon.textContent = projectEmojiForPath(projectPath)
  elements.currentProjectTitleInput.value = projectTitleForPath(projectPath)
  elements.currentProjectTitleInput.placeholder = projectPath
    ? `${projectNameFromPath(projectPath)} (add a title)`
    : 'Add a project title'
  renderNestedDatasetInfo()
  setProjectBadge(classification)
  renderRecentProjects()
  void refreshLastCommitMeta(projectPath)
  setOnboardingExpanded(!projectPath)
  setProjectDependentSectionsVisible(Boolean(projectPath))
  // Only a different project goes back to the Save tab; re-rendering the same one (e.g. Convert to subdataset) keeps the tab.
  if (projectPath !== state.headerProjectPath) {
    state.headerProjectPath = projectPath
    // The colour and the claim belong to the project that was open; a late answer about it is dropped.
    nextRequestToken('branches')
    state.analysis = null
    renderView(null)
    elements.analysisStatus.textContent = ''
    elements.newAnalysisName.value = 'analysis/'
    showHome()
  }

  // Clear the previous project's health snapshot (and re-render) *before*
  // kicking off the new fetch. Without this, other in-flight refreshes for
  // the new project (e.g. refreshWorkingTreeStatus) call renderProjectHealth()
  // as a side effect and would otherwise repaint the *previous* project's
  // remote/sync chips and button gating until the real fetch resolves.
  state.projectHealthSnapshot = null
  renderProjectHealth()
  void refreshProjectHealth(projectPath)
  applyDatasetGatedButtons(classification)
  setBidsBadge(projectPath)
}

function setBidsBadge() {
  renderKindBadges()
  renderStartNotice()
}

// The one place that decides which kind badge shows: BIDS or PRISM, never both (PRISM is a BIDS dataset with extras).
function renderKindBadges() {
  const shown = badgeVisibility(projectKind({ isBids: Boolean(state.rootProjectPath) && state.rootProjectIsBids, prism: state.rootProjectPrism }))
  elements.currentProjectBidsBadge.hidden = !shown.bids
  elements.currentProjectPrismBadge.hidden = !shown.prism
  renderSyncScopeNote() // the note names the check that gates Send
}

// Why a project that looks like BIDS is not checked. Holds only the app's own words.
function showCheckNote(text) {
  elements.currentProjectCheckNote.textContent = text
  elements.currentProjectCheckNote.hidden = text === ''
}

// Display-only: the Save gate itself runs in the main process and never trusts this.
async function refreshPrismInspect(projectPath) {
  try {
    const info = await api.inspectPrism(projectPath)
    if (projectPath !== state.rootProjectPath) return
    state.rootProjectPrism = info.kind ? info : null
    showCheckNote(info.note ?? '')
  } catch {
    state.rootProjectPrism = null
  }
  renderKindBadges()
  renderValidity() // the study's PRISM version is in the badge's hover text
  proposeAnalysisName()
  drawView() // PRISM is known only now
  updateSaveButtonState()
  renderStartNotice()
}

// The "valid / not valid" badges. Display only: Save runs its own check. Runs on open and after each Save; a newer
// run cancels the one before, and an answer for another project (or an older run) is dropped.
let validityRunId = null
async function refreshValidity(projectPath, { fresh = false } = {}) {
  if (!projectPath || projectPath !== state.rootProjectPath) return
  if (validityRunId) api.cancelCommand(validityRunId).catch(() => {})
  const runId = `prism-check-${Date.now()}`
  validityRunId = runId
  state.rootProjectCheck = { verdict: 'checking', startedAt: Date.now() }
  renderValidity()
  let check
  try {
    check = await api.checkPrism(projectPath, runId, fresh)
  } catch {
    check = { verdict: 'unchecked', reason: 'failed' }
  }
  if (runId !== validityRunId || projectPath !== state.rootProjectPath) return
  // The watcher may not have refreshed the list of changes yet: refresh it now, so "what was checked" is exact.
  await refreshWorkingTreeStatus(projectPath).catch(() => {})
  if (runId !== validityRunId || projectPath !== state.rootProjectPath) return
  validityRunId = null
  state.rootProjectCheck = check?.verdict === 'none' ? null : check
  // What the files looked like when the check finished (null = not known yet: adopted at the next render).
  // ponytail: edits made while the check is running are not detected; Save checks again itself.
  state.rootProjectCheckedSignature = state.workingTreeSnapshot ? changeSignature(state.workingTreeSnapshot.files) : null
  renderValidity()
  renderStartNotice()
}

const PRISM_BADGE_TITLE = 'PRISM project (a BIDS dataset with a PRISM project.json).'

function renderValidity() {
  const check = state.rootProjectCheck
  renderPublishChecklist()
  for (const [badge, label, studyVersion] of [[elements.currentProjectBidsBadge, 'BIDS'], [elements.currentProjectPrismBadge, 'PRISM', state.rootProjectPrism?.version]]) {
    const out = describeValidity({ label, check, studyVersion })
    badge.textContent = out.text
    badge.title = badge === elements.currentProjectPrismBadge ? [out.title, PRISM_BADGE_TITLE].filter(Boolean).join(' ') : out.title
    badge.classList.toggle('badge-ok', out.tone === 'ok')
    badge.classList.toggle('badge-bad', out.tone === 'bad')
    badge.classList.toggle('badge-wait', out.tone === 'wait')
  }
  renderSaveValidity()
}

// The result for the Save area: null when this project has none; "stale" once the changed files differ from the check.
function currentSaveValidity() {
  const snapshot = state.workingTreeSnapshot
  if (state.rootProjectCheckedSignature === null && snapshot && state.rootProjectCheck?.verdict !== 'checking') {
    state.rootProjectCheckedSignature = changeSignature(snapshot.files)
  }
  const stale = state.rootProjectCheckedSignature !== null && snapshot != null && state.rootProjectCheckedSignature !== changeSignature(snapshot.files)
  return describeSaveValidity({ check: state.rootProjectCheck, stale })
}

function renderCheckingProgress() {
  const check = state.rootProjectCheck
  const checking = check?.verdict === 'checking'
  elements.saveValidityBusy.hidden = !checking
  clearInterval(checkingTimer)
  if (!checking) return
  const tick = () => (elements.saveValidityElapsed.textContent = checkingElapsedText(Date.now() - check.startedAt))
  tick()
  checkingTimer = setInterval(tick, 1000)
}

function renderSaveValidity() {
  renderCheckingProgress()
  const out = currentSaveValidity()
  const check = state.rootProjectCheck
  elements.saveStepValid.hidden = !out
  if (!out) return
  elements.saveValidityText.textContent = out.text
  elements.saveValidityText.classList.toggle('save-validity-ok', out.tone === 'ok')
  elements.saveValidityText.classList.toggle('save-validity-bad', out.tone === 'bad')
  const problems = check.verdict === 'invalid' && Array.isArray(check.errors) ? check.errors.filter((e) => typeof e === 'string') : []
  const lines = problems.slice()
  const moreLine = problems.length ? moreProblemsLine(check.errorCount, problems.length) : null
  if (moreLine) lines.push(moreLine)
  const items = lines.map((line) => Object.assign(document.createElement('li'), { textContent: line }))
  const offers = problems.length && Array.isArray(check.leaveOut) ? check.leaveOut : []
  let offered = 0
  for (const path of offers) {
    const item = items[problems.findIndex((line) => line.startsWith(`${path}: `))]
    if (!item) continue
    const button = Object.assign(document.createElement('button'), { type: 'button', className: 'button button-ghost button-mini', textContent: 'Leave out of the check' })
    button.addEventListener('click', () => void leaveOutOfCheck(state.rootProjectPath, path, button))
    item.append(' ', button)
    offered += 1
  }
  elements.saveValidityProblems.replaceChildren(...items)
  elements.saveValidityLeaveOutHint.hidden = offered === 0
  elements.saveValidityRecheck.disabled = check.verdict === 'checking'
}

async function leaveOutOfCheck(projectPath, path, button) {
  button.disabled = true
  try {
    await api.leaveOutOfCheck(projectPath, path)
    setLastActionState(`${path} is left out of the check. Save to keep that.`, 'success')
    await refreshWorkingTreeStatus(projectPath)
    await refreshValidity(projectPath, { fresh: true })
  } catch (error) {
    button.disabled = false
    setLastActionState(String(error.message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error')
  }
}

for (const badge of [elements.currentProjectBidsBadge, elements.currentProjectPrismBadge]) {
  badge.addEventListener('click', () => {
    if (elements.saveStepValid.hidden) return
    showHome()
    elements.saveStepValid.scrollIntoView({ block: 'center' })
    elements.saveValidityRecheck.focus()
  })
}
elements.saveValidityRecheck.addEventListener('click', () => void refreshValidity(state.rootProjectPath, { fresh: true }))

function applyDatasetGatedButtons(classification) {
  state.currentProjectClassification = classification
  updateGetDataGating()
  updateSyncSectionVisibility()
}

function updateGetDataGating() {
  const gating = computeDatasetGating(state.currentProjectClassification, state.projectHealthSnapshot)

  const visible = filesToolbarVisibility(state.projectHealthSnapshot, state.currentProjectClassification)
  elements.filesGetAllButton.hidden = !visible.getAll
  elements.filesFreeAllButton.hidden = !visible.freeUp
  elements.filesGetAllButton.disabled = gating.disabled
  elements.filesGetAllButton.title = gating.title

  const dropGating = computeAnnexToolGating(
    state.currentProjectClassification,
    FREE_UP_SPACE_TITLE
  )
  elements.filesFreeAllButton.disabled = dropGating.disabled
  elements.filesFreeAllButton.title = dropGating.title

  const verifyGating = computeAnnexToolGating(
    state.currentProjectClassification,
    'Re-check every downloaded file against its recorded checksum. Can take a while on large data.'
  )
  elements.verifyDataButton.disabled = verifyGating.disabled
  elements.verifyDataButton.title = verifyGating.title
}

function updateSyncSectionVisibility() {
  const classification = state.currentProjectClassification
  const health = state.projectHealthSnapshot

  const nowVisible = computeSyncSectionVisible(classification, health)
  elements.projectNavTileSync.hidden = !nowVisible
  if (!nowVisible && elements.projectNavTileSync.getAttribute('aria-selected') === 'true') {
    selectProjectTile(DEFAULT_TOOL)
  }

  const quietMessage = computeSyncActionsQuietMessage(health)
  elements.syncActionsStrip.hidden = Boolean(quietMessage)
  elements.syncActionsQuiet.hidden = !quietMessage
  elements.syncActionsQuiet.textContent = quietMessage ?? ''
}

function setOnboardingExpanded(expanded) {
  // The full header belongs to the start screen (also when reached through Switch Project).
  elements.appHeader.classList.toggle('hero-slim', !expanded)
  elements.onboardingGroup.classList.toggle('onboarding-collapsed', !expanded)
  elements.switchProjectButton.hidden = expanded
}

// Until a project is actually opened, only "Latest Projects" / "Open Project"
// (the onboarding group) should be visible — every other card reads as
// confusing noise for a project nobody has chosen yet. Once a project opens,
// the project tabs show (Save first); each time a project is opened or
// switched we land back on the Save tab.
function setProjectDependentSectionsVisible(visible) {
  elements.projectStrip.hidden = !visible
  renderRecentProjects() // also updates Continue
  elements.projectNavGroup.hidden = !visible
  if (!visible) {
    clearTimeMachine()
  }
}

// fresh: true after a user action. The result of a fetch that started before the action must not be shown or shared.
async function refreshProjectHealth(projectPath, { fresh = false } = {}) {
  if (!projectPath) {
    state.projectHealthSnapshot = null
    state.pendingHealthFetch = null
    renderProjectHealth()
    return null
  }

  // Opening a project calls setCurrentProjectHeader (and therefore this)
  // more than once in quick succession for the same resolved path —
  // detectProjectType's initial call, then refreshDatasetList's follow-up
  // once the active dataset path is confirmed. Each call spawns several
  // real git subprocesses, so reuse an in-flight fetch for the same path
  // instead of paying for that twice and making project opens feel slow.
  if (reusePendingFetch({ pendingPath: state.pendingHealthFetch?.path, projectPath, fresh })) {
    return state.pendingHealthFetch.promise
  }

  const requestToken = nextRequestToken('projectHealth')

  const promise = (async () => {
    try {
      const health = await api.getProjectHealth(projectPath)
      if (!isLatestRequestToken('projectHealth', requestToken)) {
        return health
      }

      state.projectHealthSnapshot = health
      renderProjectHealth()
      void refreshPublishFacts(projectPath)
      // The rows show Free up space only with a remote: redraw them if that answer arrived late or changed.
      if (state.fileRowsHaveRemote !== undefined && state.fileRowsHaveRemote !== Boolean(health.hasUpstream)) {
        void refreshFileBrowser(projectPath)
      }
      return health
    } catch (error) {
      if (!isLatestRequestToken('projectHealth', requestToken)) {
        return null
      }

      state.projectHealthSnapshot = null
      renderProjectHealth(`Could not read project health: ${String(error.message)}`)
      return null
    } finally {
      if (state.pendingHealthFetch === entry) {
        state.pendingHealthFetch = null
      }
    }
  })()

  const entry = { path: projectPath, promise }
  state.pendingHealthFetch = entry
  return promise
}

// Before you publish. Display only: it never enables or blocks anything.
function renderPublishChecklist() {
  const tree = state.workingTreeSnapshot
  const health = state.projectHealthSnapshot
  const items = publishChecklist({
    unsaved: tree ? (tree.totalChanged ?? tree.files?.length ?? null) : null,
    hasUpstream: Boolean(health?.hasUpstream),
    ahead: health?.ahead ?? null,
    notThere: health?.notThere,
    kind: projectKind({ isBids: Boolean(state.rootProjectPath) && state.rootProjectIsBids, prism: state.rootProjectPrism }),
    check: state.rootProjectCheck,
    versions: state.ownVersionCount,
    description: state.projectDescription,
    docs: state.topLevelDocs
  })
  elements.publishChecklist.replaceChildren(
    ...items.map((item) => {
      const li = document.createElement('li')
      li.className = item.ok ? 'publish-done' : 'publish-todo'
      li.textContent = `${item.ok ? '✓ Done' : 'To do'}: ${item.text}`
      return li
    })
  )
}

// The two answers the list needs from disk. An answer for another project is dropped.
async function refreshPublishFacts(projectPath) {
  const [tags, description, docs] = await Promise.all([
    api.listOwnTags(projectPath).catch(() => null),
    api.readDatasetDescription(projectPath).catch(() => null),
    api.readTopLevelDocs(projectPath).catch(() => null)
  ])
  if (projectPath !== state.rootProjectPath) return
  state.ownVersionCount = Array.isArray(tags) ? tags.length : null
  state.projectDescription = description
  state.topLevelDocs = docs
  renderPublishChecklist()
}

function renderSyncScopeNote() {
  elements.syncScopeNote.textContent = describeSyncScope({
    currentBranch: state.currentBranch,
    localBranches: state.localBranches,
    kind: projectKind({ isBids: Boolean(state.rootProjectPath) && state.rootProjectIsBids, prism: state.rootProjectPrism })
  })
}

function renderSyncCards(health) {
  renderSyncScopeNote()
  const view = describeSync(health)
  elements.syncRemoteLine.textContent = view.remoteLine
  elements.syncUpdateHelp.textContent = view.update.help
  elements.syncUpdateCount.textContent = view.update.countText
  elements.syncPublishHelp.textContent = view.publish.help
  elements.syncPublishCount.textContent = view.publish.countText
  elements.syncPublishHelp.classList.toggle('sr-only', !view.publish.warn)
  renderServerState(health)
  return view
}

// The last check of the server belongs to one project and the place it was connected to then.
const checkKey = (health) => (health?.hasUpstream ? `${health.projectPath}\n${health.upstream}\n${health.remoteUrl}` : '')
const syncShown = () => !elements.projectNavGroup.hidden && !document.getElementById('sync-data-section').hidden

function renderServerState(health) {
  const key = checkKey(health)
  const check = key && state.serverCheck?.key === key ? state.serverCheck : null
  const tree = state.workingTreeSnapshot
  const view = describeCheck({ health, check, unsaved: tree ? (tree.totalChanged ?? tree.files?.length ?? null) : null })
  elements.syncStatusLine.textContent = view.text
  elements.syncStatusLine.className = `sync-state sync-state-${view.tone}`
  if (!view.trusted && health?.behind === 0) elements.syncUpdateCount.textContent = 'not checked'
  elements.syncCheckNow.disabled = view.tone === 'busy'
  renderPublishChecklist()
  // Sync was opened before the project had been read: ask now.
  if (key && !check && syncShown()) void checkServer()
}

// ask: the person pressed Check now, so the trust question may be shown.
async function checkServer({ ask = false } = {}) {
  const projectPath = state.rootProjectPath
  const health = state.projectHealthSnapshot
  const key = checkKey(health)
  if (!key || health.projectPath !== projectPath || state.pendingCommands.size > 0) return
  const before = state.serverCheck?.key === key ? state.serverCheck : null
  if (before?.running) return
  const entry = { key, running: true, ok: false, reason: '', at: null, lastOkAt: before?.lastOkAt ?? null }
  state.serverCheck = entry
  renderServerState(health)
  let result
  try {
    result = await api.checkRemote(projectPath, ask)
  } catch {
    result = { ok: false, reason: 'The check did not run.' }
  }
  // Count again with what was learnt, while the line still says it is asking.
  if (result.ok && state.rootProjectPath === projectPath) await refreshProjectHealth(projectPath, { fresh: true })
  if (state.serverCheck !== entry) return
  const now = Date.now()
  state.serverCheck = { ...entry, running: false, ok: result.ok, reason: result.reason ?? '', at: now, lastOkAt: result.ok ? now : entry.lastOkAt }
  if (checkKey(state.projectHealthSnapshot) === key) applyRemoteGatedButtons(state.projectHealthSnapshot)
}

elements.syncCheckNow.addEventListener('click', () => void checkServer({ ask: true }))
document.getElementById('project-nav-tile-sync').addEventListener('click', () => void checkServer())

// Disconnect needs a remote and must not run next to another command.
function syncDisconnectGating(health = state.projectHealthSnapshot) {
  const { disconnect } = computeRemoteGating(health)
  elements.disconnectRemoteButton.disabled = disconnect.disabled || state.pendingCommands.size > 0
  elements.disconnectRemoteButton.title = disconnect.title
}

function applyRemoteGatedButtons(health) {
  const gating = computeRemoteGating(health)

  elements.updateProjectButton.disabled = gating.update.disabled
  elements.updateProjectButton.title = gating.update.title
  elements.publishProjectButton.disabled = gating.publish.disabled
  elements.publishProjectButton.title = gating.publish.title

  syncDisconnectGating(health)
  elements.remoteInfo.hidden = gating.remoteInfo.hidden
  elements.remoteInfo.textContent = gating.remoteInfo.text

  // Wording only: it must never be able to skip the gating above.
  try {
    const view = renderSyncCards(withSessionAnswer(health, state.sourceNotSure))
    elements.updateProjectButton.title = gating.update.title || view.update.help
    elements.publishProjectButton.title = gating.publish.title || view.publish.help
  } catch {
    // keep the old text
  }
  updateGetDataGating()
  updateSyncSectionVisibility()
}

function setStatusLine(text, tone) {
  elements.projectStatusLine.textContent = text
  elements.projectStatusLine.className = `status-line status-line-${tone}`
}

elements.attentionRows.addEventListener('click', async (event) => {
  const kind = event.target.closest('button[data-attention]')?.dataset.attention
  if (kind) {
    attentionTargetButton(kind)?.click()
    return
  }

  const projectPath = readProjectPath()
  if (!projectPath) {
    return
  }
  if (event.target.closest('button[data-add-remote]')) {
    openRemoteSettings({ openForm: true })
    return
  }

  const answer = event.target.closest('button[data-source-answer]')?.dataset.sourceAnswer
  const undo = event.target.closest('button[data-source-undo]')
  if (!answer && !undo) {
    return
  }
  try {
    if (answer === 'unsure') {
      state.sourceNotSure.add(projectPath)
    } else if (answer === 'yes' || answer === 'no') {
      await api.setSourceAccepts(projectPath, answer)
    } else {
      state.sourceNotSure.delete(projectPath)
      await api.clearSourceAccepts(projectPath)
    }
  } catch (error) {
    setLastActionState(`Could not remember your answer: ${String(error.message)}`, 'error')
  }
  await refreshProjectHealth(projectPath, { fresh: true })
})

// Setup > Remote: the connected line, Add a Remote and Disconnect follow the health snapshot like the select above.
function renderRemoteSettings() {
  const projectPath = elements.commandProjectPath.value.trim()
  const remote = remoteSettingsState(state.projectHealthSnapshot, projectPath)
  elements.setupRemoteLine.textContent = remote.connectedLine
  elements.setupRemoteReason.textContent = remote.reason
  elements.setupRemoteFieldset.disabled = remote.disabled
  elements.disconnectRemoteButton.hidden = !remote.canDisconnect
}

// Opens Setup exactly like its own button does, then moves to the Remote part.
function openRemoteSettings({ openForm = false } = {}) {
  elements.openSettingsButton.click()
  elements.setupProject.open = true
  elements.setupRemoteHeading.scrollIntoView({ block: 'start' })
  if (openForm) {
    elements.addRemote.open = true
    if (state.addRemotePlace) elements.addRemoteDatasetId.focus() // the address is read-only then
    else elements.addRemoteLocation.focus()
  } else {
    elements.setupRemoteHeading.focus()
  }
}

elements.openRemoteSettingsButton.addEventListener('click', () => openRemoteSettings())

function renderSourceAcceptsSetting() {
  const projectPath = elements.commandProjectPath.value.trim()
  const setting = settingState(state.projectHealthSnapshot, projectPath)
  elements.sourceAcceptsSelect.disabled = setting.disabled
  elements.sourceAcceptsSelect.value = setting.value
  elements.sourceAcceptsReason.textContent = setting.reason
  elements.sourceAcceptsProject.textContent = projectPath ? `Project: ${projectPath}` : 'No project is open.'
}

elements.sourceAcceptsSelect.addEventListener('change', async () => {
  const projectPath = readProjectPath()
  const action = settingAction(elements.sourceAcceptsSelect.value)
  if (!projectPath || !action) {
    renderSourceAcceptsSetting()
    return
  }
  elements.sourceAcceptsSelect.disabled = true
  try {
    if (action.op === 'set') {
      await api.setSourceAccepts(projectPath, action.value)
    } else {
      await api.clearSourceAccepts(projectPath)
    }
    state.sourceNotSure.delete(projectPath)
    setLastActionState('Saved for this project.', 'success')
  } catch (error) {
    setLastActionState(`Could not save this setting: ${String(error.message)}`, 'error')
  } finally {
    // On success the new snapshot shows the new value; on error it still holds the old one, so the control snaps back.
    await refreshProjectHealth(projectPath, { fresh: true })
    elements.sourceAcceptsSelect.disabled = false
    renderSourceAcceptsSetting()
  }
})

function attentionTargetButton(kind) {
  return {
    missing: elements.filesGetAllButton,
    publish: elements.publishProjectButton,
    update: elements.updateProjectButton
  }[kind]
}

// Mirror the real buttons' gating (busy, no remote, ...) onto the row buttons.
function syncAttentionRowGating() {
  for (const rowButton of elements.attentionRows.querySelectorAll('button[data-attention]')) {
    const button = attentionTargetButton(rowButton.dataset.attention)
    rowButton.disabled = button.disabled
    rowButton.title = button.title
  }
  for (const rowButton of elements.attentionRows.querySelectorAll('button[data-source-answer], button[data-source-undo], button[data-add-remote]')) {
    rowButton.disabled = state.pendingCommands.size > 0
  }
}

function renderAttentionRows(health) {
  const rows = computeAttentionRows(health)
  state.saveTabNeeds.unsent = rows.some((row) => row.kind === 'publish')
  updateSaveTabMarker()
  elements.attentionRows.hidden = rows.length === 0
  elements.attentionRows.innerHTML = rows
    .map((row) => {
      const button = (attrs, text) => `<button class="button button-ghost button-inline" type="button" ${attrs}>${escapeHtml(text)}</button>`
      if (row.kind === 'question') {
        const answers = row.answers.map((answer) => button(`data-source-answer="${escapeHtml(answer.answer)}"`, answer.text)).join('')
        return `<div class="attention-row attention-row-calm"><span>${escapeHtml(row.label)}</span>` +
          `<span class="attention-actions" role="group" aria-label="${escapeHtml(row.groupLabel)}">${answers}</span></div>`
      }
      if (row.kind === 'readonly') {
        return `<div class="attention-row attention-row-calm"><span>${escapeHtml(row.label)}</span>` +
          `<span class="attention-actions">${button('data-add-remote', row.action)}${button('data-source-undo', row.undo)}</span></div>`
      }
      return `<div class="attention-row"><span>${escapeHtml(row.label)}</span>${button(`data-attention="${row.kind}"`, row.action)}</div>`
    })
    .join('')
  syncAttentionRowGating()
}

function renderProjectHealth(overrideMessage = null) {
  renderSourceAcceptsSetting()
  renderRemoteSettings()
  if (overrideMessage) {
    setStatusLine(overrideMessage, 'neutral')
    renderAttentionRows(null)
    return
  }

  const health = withSessionAnswer(state.projectHealthSnapshot, state.sourceNotSure)
  applyRemoteGatedButtons(state.projectHealthSnapshot)
  updateSaveButtonState() // the Save buttons offer sending only with a server
  renderAttentionRows(health)

  if (!health) {
    setStatusLine('Select a project to see its save, sync, and data status.', 'neutral')
    return
  }

  const statusLine = computeStatusLine(state.workingTreeSnapshot, health)
  setStatusLine(statusLine.label, statusLine.tone)
}

function classificationForPath(projectPath) {
  if (!projectPath) {
    return 'unknown'
  }

  if (state.rootProjectPath && projectPath !== state.rootProjectPath) {
    return 'dataset'
  }

  return state.rootProjectClassification
}

function setProjectBadge(classification) {
  const badge = describeTypeBadge(classification ?? 'unknown')
  elements.currentProjectBadge.classList.remove('badge-git', 'badge-dataset', 'badge-superdataset', 'badge-unknown')
  elements.currentProjectBadge.classList.add(badge.className)
  elements.currentProjectBadge.textContent = badge.text
  elements.currentProjectBadge.title = badge.title ?? ''
  elements.currentProjectBadge.hidden = badge.hidden // a normal DataLad project needs no badge; the text stays for tests and screen readers
}

const BUSY_LABEL_FILE_COUNT_THRESHOLD = 20

function setButtonBusy(button, busy, busyLabel = 'Working…') {
  if (!button) {
    return
  }

  if (busy) {
    if (!button.dataset.idleLabel) {
      button.dataset.idleLabel = button.textContent
    }
    button.disabled = true
    button.classList.add('is-busy')
    button.textContent = busyLabel
    syncAttentionRowGating()
    updateDataPanelButtons()
    return
  }

  button.classList.remove('is-busy')
  button.disabled = false
  if (button.dataset.idleLabel) {
    button.textContent = button.dataset.idleLabel
    delete button.dataset.idleLabel
  }
  syncAttentionRowGating()
  updateDataPanelButtons()
}

// copyText: a note the person can copy for someone else (the server admin), offered beside the chip.
function setLastActionState(text, tone, copyText) {
  elements.lastActionState.classList.remove('state-idle', 'state-success', 'state-warning', 'state-error')

  if (tone === 'success') {
    elements.lastActionState.classList.add('state-success')
  } else if (tone === 'warning') {
    elements.lastActionState.classList.add('state-warning')
  } else if (tone === 'error') {
    elements.lastActionState.classList.add('state-error')
  } else {
    elements.lastActionState.classList.add('state-idle')
  }

  elements.lastActionState.textContent = text
  elements.lastActionCopy.hidden = !copyText
  elements.lastActionCopy.dataset.copyText = copyText ?? ''
  elements.lastActionCopy.textContent = 'Copy note for the server admin'
}

// execCommand on a temporary textarea, not navigator.clipboard: the app refuses every permission request.
function copyLastActionNote() {
  const area = document.createElement('textarea')
  area.value = elements.lastActionCopy.dataset.copyText
  document.body.append(area)
  area.select()
  const copied = document.execCommand('copy')
  area.remove()
  elements.lastActionCopy.textContent = copied ? 'Copied' : 'Could not copy'
}
elements.lastActionCopy.addEventListener('click', copyLastActionNote)

function setBranchStatus(text, tone) {
  elements.branchStatus.classList.remove('branch-status-idle', 'branch-status-success', 'branch-status-error')

  if (tone === 'success') {
    elements.branchStatus.classList.add('branch-status-success')
  } else if (tone === 'error') {
    elements.branchStatus.classList.add('branch-status-error')
  } else {
    elements.branchStatus.classList.add('branch-status-idle')
  }

  elements.branchStatus.textContent = text
  // The status sits inside the folded "work in parallel" box; an error must not stay hidden there.
  if (tone === 'error') elements.parallelWork.open = true
}


function setLastCommitMeta(text, tone, tooltip = '') {
  elements.lastCommitMeta.classList.remove(
    'hero-meta-idle',
    'hero-meta-reminder',
    'hero-meta-alert',
    'hero-meta-has-tooltip'
  )

  if (tone === 'reminder') {
    elements.lastCommitMeta.classList.add('hero-meta-reminder')
  } else if (tone === 'alert') {
    elements.lastCommitMeta.classList.add('hero-meta-alert')
  } else {
    elements.lastCommitMeta.classList.add('hero-meta-idle')
  }

  elements.lastCommitMeta.textContent = text

  if (tooltip) {
    elements.lastCommitMeta.classList.add('hero-meta-has-tooltip')
    elements.lastCommitMeta.setAttribute('title', tooltip)
    elements.lastCommitMeta.setAttribute('data-tooltip', tooltip)
    elements.lastCommitMeta.setAttribute('tabindex', '0')
    return
  }

  elements.lastCommitMeta.removeAttribute('title')
  elements.lastCommitMeta.removeAttribute('data-tooltip')
  elements.lastCommitMeta.removeAttribute('tabindex')
}

function loadRecentProjects() {
  try {
    const raw = localStorage.getItem(RECENT_PROJECTS_STORAGE_KEY)
    const rawEmojis = localStorage.getItem(RECENT_PROJECT_EMOJIS_STORAGE_KEY)
    const rawTitles = localStorage.getItem(RECENT_PROJECT_TITLES_STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    const parsedEmojis = rawEmojis ? JSON.parse(rawEmojis) : {}
    const parsedTitles = rawTitles ? JSON.parse(rawTitles) : {}
    state.recentProjects = sanitizeRecentProjects(parsed)
    state.recentProjectEmojiByPath = sanitizeRecentProjectEmojiMap(parsedEmojis)
    state.recentProjectTitleByPath = sanitizeRecentProjectTitleMap(parsedTitles)
  } catch {
    state.recentProjects = []
    state.recentProjectEmojiByPath = {}
    state.recentProjectTitleByPath = {}
  }

  for (const projectPath of state.recentProjects) {
    ensureProjectEmoji(projectPath)
  }

  persistRecentProjects()
  renderRecentProjects()
}

function persistRecentProjects() {
  try {
    localStorage.setItem(RECENT_PROJECTS_STORAGE_KEY, JSON.stringify(state.recentProjects))
    localStorage.setItem(RECENT_PROJECT_EMOJIS_STORAGE_KEY, JSON.stringify(state.recentProjectEmojiByPath))
    localStorage.setItem(RECENT_PROJECT_TITLES_STORAGE_KEY, JSON.stringify(state.recentProjectTitleByPath))
  } catch {
    // Ignore storage errors (for example private mode restrictions).
  }
}

function sanitizeRecentProjects(candidate) {
  if (!Array.isArray(candidate)) {
    return []
  }

  const uniquePaths = []
  for (const entry of candidate) {
    if (typeof entry !== 'string') {
      continue
    }

    const normalizedEntry = entry.trim()
    if (!normalizedEntry || uniquePaths.includes(normalizedEntry)) {
      continue
    }

    uniquePaths.push(normalizedEntry)
    if (uniquePaths.length >= MAX_RECENT_PROJECTS) {
      break
    }
  }

  return uniquePaths
}

function sanitizeRecentProjectEmojiMap(candidate) {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return {}
  }

  const safeMap = {}
  for (const [projectPath, emoji] of Object.entries(candidate)) {
    const normalizedPath = projectPath.trim()
    if (!normalizedPath || typeof emoji !== 'string') {
      continue
    }

    if (PROJECT_EMOJI_CHOICES.includes(emoji)) {
      safeMap[normalizedPath] = emoji
    }
  }

  return safeMap
}

function sanitizeRecentProjectTitleMap(candidate) {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return {}
  }

  const safeMap = {}
  for (const [projectPath, title] of Object.entries(candidate)) {
    const normalizedPath = projectPath.trim()
    const trimmedTitle = typeof title === 'string' ? title.trim() : ''
    if (!normalizedPath || !trimmedTitle) {
      continue
    }

    safeMap[normalizedPath] = trimmedTitle.slice(0, 80)
  }

  return safeMap
}

function rememberRecentProject(projectPath) {
  const normalizedPath = projectPath?.trim()
  if (!normalizedPath) {
    return
  }

  ensureProjectEmoji(normalizedPath)

  state.recentProjects = [normalizedPath, ...state.recentProjects.filter((entry) => entry !== normalizedPath)].slice(
    0,
    MAX_RECENT_PROJECTS
  )

  persistRecentProjects()
  renderRecentProjects()
}

// "Continue with <latest project>" belongs to the start screen: hidden while a project is open or when there is none.
function updateContinueButton() {
  const hidden = state.recentProjects.length === 0 || !elements.projectStrip.hidden
  elements.continueProjectButton.hidden = hidden
  if (hidden) {
    elements.continueProjectError.hidden = true
  }
}

function renderRecentProjects() {
  const currentPath = elements.projectPath.value.trim()

  updateContinueButton()
  elements.startRecent.hidden = state.recentProjects.length === 0
  if (state.recentProjects.length === 0) {
    elements.recentProjectsOutput.innerHTML = ''
    return
  }

  const latestPath = state.recentProjects[0]
  elements.continueProjectName.textContent = projectTitleForPath(latestPath) || projectNameFromPath(latestPath)

  const listed = state.recentProjects.slice(elements.continueProjectButton.hidden ? 0 : 1)
  elements.recentProjectsTitle.hidden = listed.length === 0
  const slots = listed.map((projectPath) => {
    const displayName = projectTitleForPath(projectPath) || projectNameFromPath(projectPath)
    const iconEmoji = projectEmojiForPath(projectPath)
    const isActive = projectPath === currentPath
    return (
      '<button type="button" class="recent-project-slot' +
      `${isActive ? ' recent-project-slot-active' : ''}" ` +
      `data-recent-project-path="${escapeHtml(projectPath)}" title="${escapeHtml(projectPath)}">` +
      `<span class="recent-project-icon" aria-hidden="true">${escapeHtml(iconEmoji)}</span>` +
      `<span class="recent-project-name">${escapeHtml(displayName)}</span>` +
      '</button>'
    )
  })

  elements.recentProjectsOutput.innerHTML = `<div class="recent-projects-line">${slots.join('')}</div>`
}

function projectNameFromPath(projectPath) {
  const normalized = String(projectPath).replaceAll('\\', '/').replace(/\/+$/, '')
  const segments = normalized.split('/').filter(Boolean)
  return segments.at(-1) ?? normalized
}

function projectEmojiForPath(projectPath) {
  const normalizedPath = projectPath?.trim()
  if (!normalizedPath) {
    return '📁'
  }

  return state.recentProjectEmojiByPath[normalizedPath] ?? ensureProjectEmoji(normalizedPath)
}

function ensureProjectEmoji(projectPath) {
  const normalizedPath = projectPath?.trim()
  if (!normalizedPath) {
    return '📁'
  }

  const existing = state.recentProjectEmojiByPath[normalizedPath]
  if (existing) {
    return existing
  }

  const usedEmojis = new Set(Object.values(state.recentProjectEmojiByPath))
  const availablePool = PROJECT_EMOJI_CHOICES.filter((emoji) => !usedEmojis.has(emoji))
  const selectionPool = availablePool.length ? availablePool : PROJECT_EMOJI_CHOICES
  const selectedEmoji = selectionPool[Math.floor(Math.random() * selectionPool.length)]
  state.recentProjectEmojiByPath[normalizedPath] = selectedEmoji
  return selectedEmoji
}

function projectTitleForPath(projectPath) {
  const normalizedPath = projectPath?.trim()
  if (!normalizedPath) {
    return ''
  }

  return state.recentProjectTitleByPath[normalizedPath] ?? ''
}

function setProjectTitleForPath(projectPath, title) {
  const normalizedPath = projectPath?.trim()
  if (!normalizedPath) {
    return
  }

  const trimmedTitle = title.trim()
  if (trimmedTitle) {
    state.recentProjectTitleByPath[normalizedPath] = trimmedTitle
  } else {
    delete state.recentProjectTitleByPath[normalizedPath]
  }

  persistRecentProjects()
}

function renderNestedDatasetInfo() {
  const text = state.rootProjectPath
    ? describeFolders(state.datasets, { bidsLike: state.rootProjectIsBids || state.rootProjectPrism?.kind === 'prism' })
    : ''
  elements.currentProjectNestedInfo.hidden = text === ''
  elements.currentProjectNestedInfo.textContent = text
}

elements.currentProjectTitleInput.addEventListener('input', () => {
  setProjectTitleForPath(state.rootProjectPath, elements.currentProjectTitleInput.value)
  renderRecentProjects()
})

// Defaults to true when never set: an opt-out, not opt-in, preference.
function isBidsAutoNestEnabled() {
  try {
    const stored = localStorage.getItem(BIDS_AUTO_NEST_STORAGE_KEY)
    return stored === null ? true : stored === '1'
  } catch {
    return true
  }
}

// Tips are hints only (step numbers, explanations, the message nudge); the check and the message box stay. Default on.
const SAVE_TIPS_STORAGE_KEY = 'worldlineDesktop.saveTips'
function initSaveTipsToggle() {
  let on = true
  try {
    on = localStorage.getItem(SAVE_TIPS_STORAGE_KEY) !== '0'
  } catch {}
  const apply = () => elements.savePanel.classList.toggle('save-tips-off', !elements.saveTipsToggle.checked)
  elements.saveTipsToggle.checked = on
  apply()
  elements.saveTipsToggle.addEventListener('change', () => {
    apply()
    try {
      localStorage.setItem(SAVE_TIPS_STORAGE_KEY, elements.saveTipsToggle.checked ? '1' : '0')
    } catch {}
  })
}

// Read-only. Lines are collected either way, so turning it on after a slow Save still shows what happened.
function initCommandLog() {
  const KEY = 'worldlineDesktop.commandLog'
  const { commandLog, commandLogToggle: toggle, commandLogOutput } = elements
  try {
    toggle.checked = localStorage.getItem(KEY) === '1'
  } catch {}
  const apply = () => {
    commandLog.hidden = !toggle.checked
  }
  apply()
  toggle.addEventListener('change', () => {
    apply()
    commandLog.open = toggle.checked
    try {
      localStorage.setItem(KEY, toggle.checked ? '1' : '0')
    } catch {}
  })
  const kept = []
  api.onCommandLog((lines) => {
    // Follow the newest line, unless the person scrolled up to read.
    const atEnd = commandLogOutput.scrollHeight - commandLogOutput.scrollTop - commandLogOutput.clientHeight < 40
    commandLogOutput.textContent = appendLog(kept, lines)
    if (atEnd) commandLogOutput.scrollTop = commandLogOutput.scrollHeight
  })
}

function initBidsAutoNestToggle() {
  elements.bidsAutoNestToggle.checked = isBidsAutoNestEnabled()
  elements.bidsAutoNestToggle.addEventListener('change', () => {
    try {
      localStorage.setItem(BIDS_AUTO_NEST_STORAGE_KEY, elements.bidsAutoNestToggle.checked ? '1' : '0')
    } catch {
      // Ignore storage errors (for example private mode restrictions).
    }
  })
}

function renderFileListing(listing, query) {
  const normalizedQuery = query.trim().toLowerCase()
  const shown = visibleEntries(listing.entries)
  const filteredEntries = normalizedQuery
    ? shown.filter((entry) => entry.relativePath.toLowerCase().includes(normalizedQuery))
    : shown

  if (!filteredEntries.length) {
    return '<p>No matching files or folders.</p>'
  }

  const tree = buildFileTree(listing.rootPath, filteredEntries)
  const treeHtml = renderFileTreeNodes(tree.children, Boolean(normalizedQuery), 0)
  const finderHeader =
    '<div class="finder-header"><span>Item</span><span class="finder-header-action">Actions</span></div>'
  const truncatedNote = listing.truncated
    ? '<p class="hint">Some folders have more items than can be shown here. Use Open to browse them in your file manager.</p>'
    : ''

  return `<p class="hint">Expand folders to load them. Search covers folders you have expanded.</p>${renderFilesLegend()}${finderHeader}${treeHtml}${truncatedNote}`
}

function buildFileTree(rootPath, entries) {
  const root = {
    name: '.',
    type: 'directory',
    absolutePath: rootPath,
    gitStatus: null,
    children: new Map()
  }
  const metadataByRelative = new Map(
    entries.map((entry) => [
      entry.relativePath,
      {
        absolutePath: entry.absolutePath,
        gitStatus: entry.gitStatus ?? null,
        annexPresent: entry.annexPresent ?? null,
        saved: entry.saved
      }
    ])
  )

  for (const entry of entries) {
    const segments = entry.relativePath.split('/').filter(Boolean)
    let currentNode = root
    let currentRelativePath = ''

    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index]
      const isLeaf = index === segments.length - 1
      currentRelativePath = currentRelativePath ? `${currentRelativePath}/${segment}` : segment

      if (!currentNode.children.has(segment)) {
        const pathMetadata = isLeaf
          ? {
              absolutePath: entry.absolutePath,
              gitStatus: entry.gitStatus ?? null,
              annexPresent: entry.annexPresent ?? null,
              saved: entry.saved
            }
          : metadataByRelative.get(currentRelativePath) ?? {
              absolutePath: null,
              gitStatus: null,
              annexPresent: null
            }

        currentNode.children.set(segment, {
          name: segment,
          relativePath: currentRelativePath,
          type: isLeaf ? entry.type : 'directory',
          absolutePath: pathMetadata.absolutePath,
          gitStatus: pathMetadata.gitStatus,
          annexPresent: pathMetadata.annexPresent,
          saved: pathMetadata.saved,
          locked: isLeaf ? entry.locked : undefined,
          children: new Map()
        })
      }

      const nextNode = currentNode.children.get(segment)
      if (isLeaf && !nextNode.absolutePath) {
        nextNode.absolutePath = entry.absolutePath
      }

      if (isLeaf && !nextNode.gitStatus) {
        nextNode.gitStatus = entry.gitStatus ?? null
      }

      if (isLeaf && nextNode.annexPresent === null) {
        nextNode.annexPresent = entry.annexPresent ?? null
      }

      if (!isLeaf) {
        nextNode.type = 'directory'
        const dirMeta = metadataByRelative.get(currentRelativePath)
        if (dirMeta?.gitStatus) {
          nextNode.gitStatus = dirMeta.gitStatus
        }
        if (dirMeta?.annexPresent !== undefined && nextNode.annexPresent === null) {
          nextNode.annexPresent = dirMeta.annexPresent ?? null
        }
      }
      currentNode = nextNode
    }
  }

  return root
}

function renderFileTreeNodes(children, expandAll, depth) {
  const nodes = [...children.values()].sort((left, right) => {
    if (left.type !== right.type) {
      return left.type === 'directory' ? -1 : 1
    }
    return left.name.localeCompare(right.name)
  })

  const hasRemote = Boolean(state.projectHealthSnapshot?.hasUpstream)
  state.fileRowsHaveRemote = hasRemote // health may arrive after the rows: see fetchProjectHealth
  const items = nodes
    .map((node) => {
      const openButton = node.absolutePath
        ? renderActionButton({ action: 'open', label: 'Open', title: 'Show it in your file manager.' }, { 'data-entry-path': node.absolutePath })
        : ''
      const dataButtons = rowDataActions(node, { hasRemote })
        .map((data) => renderActionButton(data, { 'data-data-action': data.action, 'data-data-path': node.relativePath }))
        .join('')
      const iconClass = node.type === 'directory' ? 'file-icon file-icon-folder' : 'file-icon file-icon-file'
      const statusBadge = renderChangeMarker(node)
      const annexBadge = renderAnnexBadge(node.annexPresent)
      const originButton = node.type === 'directory'
        ? ''
        : renderActionButton({ action: 'origin', label: 'How was this file made?', title: '' }, { 'data-origin-path': node.relativePath })
      const label =
        `<span class="finder-name-cell"><span class="${iconClass}" aria-hidden="true"></span>` +
        `<span class="file-name">${escapeHtml(node.name)}</span>${statusBadge}${annexBadge}</span>`

      if (node.type === 'directory') {
        const openAttribute = expandAll || state.fileOpenDirs.has(node.relativePath) ? ' open' : ''
        // A brand-new untracked top-level folder shows up as gitStatus
        // 'changed' at the directory level (git only reports a status line
        // per file, not per folder — 'untracked' only appears on the files
        // inside it), so the real signal for "not yet a subdataset" is
        // whether it's registered in state.datasets, not its gitStatus.
        const isRegisteredSubdataset = (state.datasets ?? []).some((dataset) => dataset.relativePath === node.name)
        const convertButton =
          depth === 0 && !isRegisteredSubdataset && !node.saved && node.name.toLowerCase() !== 'derivatives'
            ? `<button type="button" class="button button-ghost button-mini" data-convert-subdataset-path="${escapeHtml(node.name)}">Convert to subdataset</button>`
            : ''
        return (
          '<li class="file-node folder-node">' +
          `<details data-dir-path="${escapeHtml(node.relativePath)}"${openAttribute}>` +
          '<summary class="finder-row finder-row-folder">' +
          label +
          `<span class="finder-action-cell">${convertButton}${dataButtons}${openButton}</span>` +
          '</summary>' +
          renderFileTreeNodes(node.children, expandAll, depth + 1) +
          '</details>' +
          '</li>'
        )
      }

      return (
        '<li class="file-node file-row finder-row">' +
        label +
        `<span class="finder-action-cell">${originButton}${dataButtons}${openButton}</span>` +
        '</li>'
      )
    })
    .join('')

  return `<ul class="file-list depth-${depth}">${items}</ul>`
}

function renderGitStatusBadge(gitStatus) {
  if (!gitStatus) {
    return ''
  }

  const label = changeLabel({ status: gitStatus })
  return `<span class="file-status file-status-${escapeHtml(gitStatus)}">${escapeHtml(label)}</span>`
}

const CMD_PREVIEW_PATH_ARG_LIMIT = 8
const CMD_PREVIEW_CHAR_LIMIT = 600

// Large operations (saving thousands of files from a huge dataset, etc.)
// pass huge argument lists — showing them all turns this panel into an
// unreadable wall of text. Preview the command/flags plus a handful of
// path args and summarize the rest; the full argument list is still
// available below in "Raw command result" for anyone who needs it.
function buildCroppedCmdLine(command, args) {
  const fullLine = [command, ...args].join(' ')
  if (fullLine.length <= CMD_PREVIEW_CHAR_LIMIT) {
    return fullLine
  }

  const separatorIndex = args.indexOf('--')
  const flagArgs = separatorIndex === -1 ? [] : args.slice(0, separatorIndex + 1)
  const pathArgs = separatorIndex === -1 ? [] : args.slice(separatorIndex + 1)

  if (pathArgs.length > CMD_PREVIEW_PATH_ARG_LIMIT) {
    const shown = pathArgs.slice(0, CMD_PREVIEW_PATH_ARG_LIMIT)
    const remaining = pathArgs.length - shown.length
    return `${[command, ...flagArgs, ...shown].join(' ')} … (+${remaining} more file${remaining === 1 ? '' : 's'})`
  }

  return `${fullLine.slice(0, CMD_PREVIEW_CHAR_LIMIT)}…`
}

function loadingPanelHtml(message) {
  return `<p>${escapeHtml(message)}</p><div class="loading-bar" role="progressbar" aria-label="${escapeHtml(
    message
  )}"></div>`
}

function nextRequestToken(key) {
  const nextToken = (state.requestTokens[key] ?? 0) + 1
  state.requestTokens[key] = nextToken
  return nextToken
}

function isLatestRequestToken(key, token) {
  return state.requestTokens[key] === token
}

// Last, and not awaited: a top-level await here would hold back every
// listener registered above until git answers (slow on Windows).
void api.checkEnvironment().then((d) => showSetupBadge(d.report)).catch(() => {})
void refreshGitIdentity().then(() => {
  if (state.gitIdentity.available && !state.gitIdentity.complete) {
    openIdentityDialog()
  }
})

// Browse a server over ssh (Create project > Network Folder, address ssh://server/folder). The main process checks
// the address and only lists folder names; names come from the server, so they only go in with textContent.
const sshBrowseFocus = trapFocus(elements.sshBrowseOverlay)
let sshBrowseTarget = null // the listing being shown: { address, parent, folders }

function closeSshBrowse() {
  elements.sshBrowseOverlay.hidden = true
  sshBrowseTarget = null
  sshBrowseFocus.restore()
}

function sshFolderButton(label, address) {
  const item = document.createElement('li')
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'button button-ghost button-inline'
  button.textContent = label
  button.addEventListener('click', () => void loadSshFolders(address))
  item.append(button)
  return item
}

function renderSshBrowse(listing) {
  sshBrowseTarget = listing
  elements.sshBrowsePath.textContent = listing.address
  elements.sshBrowseNote.textContent = listing.folders.length === 0 ? 'No folders in here.' : ''
  const items = listing.folders.map((name) => sshFolderButton(`📁 ${name}`, `${listing.address.replace(/\/$/, '')}/${encodeURIComponent(name)}`))
  if (listing.parent) items.unshift(sshFolderButton('⬆ Up one folder', listing.parent))
  elements.sshBrowseList.replaceChildren(...items)
  elements.sshBrowseUse.disabled = false
}

async function loadSshFolders(address) {
  elements.sshBrowseNote.textContent = 'Connecting…'
  elements.sshBrowseUse.disabled = true
  try {
    renderSshBrowse(await api.listSshFolders(address))
  } catch (error) {
    sshBrowseTarget = null
    elements.sshBrowseList.replaceChildren()
    elements.sshBrowseNote.textContent = String(error.message ?? error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  }
}

function sshBrowse(input) {
  sshBrowseFocus.remember()
  elements.sshBrowseOverlay.hidden = false
  elements.sshBrowseList.replaceChildren()
  elements.sshBrowsePath.textContent = input.value.trim()
  sshBrowseTarget = null
  void loadSshFolders(input.value.trim())
  elements.sshBrowseCancel.focus()
  return true
}

elements.sshBrowseCancel.addEventListener('click', closeSshBrowse)
elements.sshBrowseOverlay.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeSshBrowse()
})
elements.sshBrowseUse.addEventListener('click', () => {
  if (!sshBrowseTarget?.address) return
  elements.getRemoteSourceNetwork.value = sshBrowseTarget.address
  elements.getRemoteSourceNetwork.dispatchEvent(new Event('input', { bubbles: true }))
  closeSshBrowse()
})

// Connection favorites: a name for an address, kept on this computer. Setup edits the list; Create project only
// fills the address field from it (nothing runs until Create). Names and addresses are plain text (textContent).
const FAVORITES_STORAGE_KEY = 'worldlineDesktop.favorites'
let favorites = []
try {
  favorites = cleanFavorites(JSON.parse(localStorage.getItem(FAVORITES_STORAGE_KEY) ?? '[]'))
} catch {}

function saveFavorites() {
  try {
    localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(favorites))
  } catch {}
}

function renderFavorites() {
  elements.favoritesList.replaceChildren(
    ...favorites.map((favorite) => {
      const item = document.createElement('li')
      const name = Object.assign(document.createElement('strong'), { textContent: favorite.name })
      const address = Object.assign(document.createElement('span'), { className: 'favorites-address', textContent: favorite.address })
      const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'button button-ghost button-inline', textContent: 'Remove' })
      remove.setAttribute('aria-label', `Remove favorite ${favorite.name}`)
      remove.addEventListener('click', () => {
        favorites = removeFavorite(favorites, favorite.name)
        saveFavorites()
        renderFavorites()
      })
      item.append(name, address, remove)
      return item
    })
  )
  for (const [row, target] of [[elements.urlFavorites, 'url'], [elements.networkFavorites, 'network']]) {
    const saved = favorites.filter((favorite) => favoriteTarget(favorite.address) === target)
    row.replaceChildren(...saved.map(favoriteIcon))
    row.hidden = saved.length === 0
  }
}

// A saved address as a button under its source type. It only fills the field: nothing runs until Create.
function favoriteIcon({ name, address }) {
  const isUrl = favoriteTarget(address) === 'url'
  const button = Object.assign(document.createElement('button'), { type: 'button', className: 'button button-ghost server-icon', title: address })
  const icon = Object.assign(document.createElement('span'), { className: 'server-symbol', textContent: isUrl ? '🌐' : /^(ssh:|smb:|\\\\)/i.test(address) ? '🖥️' : '📁' })
  icon.setAttribute('aria-hidden', 'true')
  button.append(icon, Object.assign(document.createElement('span'), { className: 'server-name', textContent: name }))
  button.addEventListener('click', () => {
    const field = isUrl ? elements.getRemoteSourceUrl : elements.getRemoteSourceNetwork
    field.value = address
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  return button
}

elements.favoritesAdd.addEventListener('click', () => {
  const added = addFavorite(favorites, { name: elements.favoritesName.value, address: elements.favoritesAddress.value })
  if (added.error) {
    elements.favoritesNote.textContent = added.error
    return
  }
  favorites = added.list
  saveFavorites()
  elements.favoritesName.value = ''
  elements.favoritesAddress.value = ''
  elements.favoritesNote.textContent = 'Added.'
  renderFavorites()
})

renderFavorites()

// `worldline /path/to/project`: opens like a click in "Latest Projects", so the trust prompt still decides.
const openLaunchPath = async (path) => {
  if (typeof path !== 'string' || !path) return
  try {
    await openRecentProject(path)
  } catch (error) {
    setLastActionState(`Could not open ${path}: ${error.message}`, 'error')
  }
}
api.onLaunchPath(openLaunchPath)
await openLaunchPath(await api.takeLaunchPath())
