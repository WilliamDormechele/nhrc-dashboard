const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");

function read(relativePath) {
  // Git may check out files with CRLF on Windows and LF on Linux.
  // Validate the same source content regardless of local line endings.
  return fs.readFileSync(path.join(root, relativePath), "utf8").replace(/\r\n/g, "\n");
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

const projectConfig = read("public/data/project-config.js");
const projectsJs = read("public/js/projects.js");
const wp2Html = read("public/projects/physio-hemab-wp2/index.html");
const wp2DashboardJs = read("public/projects/physio-hemab-wp2/dashboard.js");
const wp2Styles = read("public/projects/physio-hemab-wp2/styles.css");
const firebaseConfigJs = read("public/js/firebase-config.js");
const nativeDeployScript = read("integrations/physio-hemab-wp2/scripts/deploy-native-dashboard.ps1");
const snapshotPublisher = read("integrations/physio-hemab-wp2/src/publish_firestore.py");
const syncPublishScript = read("integrations/physio-hemab-wp2/scripts/sync-and-publish.ps1");
const autoRefreshInstaller = read("integrations/physio-hemab-wp2/scripts/install-auto-refresh-task.ps1");
const disableAutoRefreshScript = read("integrations/physio-hemab-wp2/scripts/disable-auto-refresh-task.ps1");
const githubRefreshSecretsScript = read("integrations/physio-hemab-wp2/scripts/configure-github-refresh-secrets.ps1");
const refreshEndpointScript = read("integrations/physio-hemab-wp2/scripts/configure-refresh-endpoint.ps1");
const refreshEndpointConfigurator = read("integrations/physio-hemab-wp2/src/configure_refresh_endpoint.py");
const deployFreeRefreshWorkerScript = read("integrations/physio-hemab-wp2/scripts/deploy-free-refresh-worker.ps1");
const cloudRefreshWorker = read("integrations/physio-hemab-wp2/refresh-worker/worker.js");
const cloudRefreshWorkerConfig = read("integrations/physio-hemab-wp2/refresh-worker/wrangler.toml");
const cloudRefreshWorkflow = read(".github/workflows/physio-hemab-wp2-refresh.yml");
const envTemplate = read("integrations/physio-hemab-wp2/config.example.env");
const mainFieldMap = read("integrations/physio-hemab-wp2/field-map.main.json");
const devicesFieldMap = read("integrations/physio-hemab-wp2/field-map.devices.json");
const schema = read("integrations/physio-hemab-wp2/sql/schema.sql");
const views = read("integrations/physio-hemab-wp2/sql/views.sql");
const syncPy = read("integrations/physio-hemab-wp2/src/sync.py");
const compose = read("integrations/physio-hemab-wp2/compose.yaml");

[
  "hemab:",
  "hdss:",
  "brave:"
].forEach((existingProject) => {
  assert(
    projectConfig.includes(existingProject),
    `Existing project configuration missing: ${existingProject}`
  );
});

assert(
  projectConfig.includes('"physio-hemab-wp2"'),
  "Physio-HeMAB WP2 project configuration is missing."
);

assert(
  projectConfig.includes('dashboardEmbedUrl: "projects/physio-hemab-wp2/index.html"'),
  "Physio-HeMAB WP2 dashboard shell is not configured."
);

assert(
  projectsJs.includes('const LOCAL_PROJECT_CODES = ["physio-hemab-wp2"]'),
  "Physio-HeMAB WP2 safe local project exposure is missing."
);

assert(
  projectConfig.includes('dashboardMode: "native"'),
  "Physio-HeMAB WP2 must use the secure native dashboard mode."
);

[
  "Overview",
  "Recruitment",
  "Forms &amp; Completion",
  "Activity Diary",
  "Devices",
  "Data Quality",
  "Sync Status",
  "Performance &amp; Targets"
].forEach((sectionName) => {
  assert(
    wp2Html.includes(sectionName),
    `Native WP2 dashboard section missing: ${sectionName}`
  );
});

assert(
  wp2DashboardJs.includes("wp2Snapshot") &&
    wp2DashboardJs.includes("wp2Config") &&
    wp2DashboardJs.includes("setFacilityFilter") &&
    wp2DashboardJs.includes("setCollectorFilter") &&
    wp2DashboardJs.includes("returnWindowDays"),
  "Native WP2 dashboard interactions are incomplete."
);

assert(
  wp2Styles.includes("--navy: #17324d") &&
    wp2Styles.includes(".global-filters") &&
    wp2Styles.includes(".kpi-card.problem") &&
    wp2Styles.includes(".filter-row-active"),
  "Native WP2 executive styling is incomplete."
);

assert(
  wp2DashboardJs.includes("setDimensionFilter") &&
    wp2DashboardJs.includes("sameFilterValue") &&
    wp2DashboardJs.includes('{ toggle: true }') &&
    wp2DashboardJs.includes("isSameSelection") &&
    wp2DashboardJs.includes("active-filter-chip") &&
    wp2DashboardJs.includes("activeFilterChipList") &&
    wp2DashboardJs.includes("getElementsAtEventForMode") &&
    wp2DashboardJs.includes('canvas.addEventListener("click"') &&
    wp2DashboardJs.includes("delete options.onClick") &&
    wp2Html.includes("activeFilterChipList") &&
    wp2Html.includes("WP2 UI build 2026-12-06.7"),
  "Repeat-click chart/table filter clearing is missing."
);

assert(
  !wp2DashboardJs.includes(".onSnapshot(") &&
    !wp2DashboardJs.includes("startLiveDashboardListener") &&
    wp2DashboardJs.includes("refreshDataFromRedcap") &&
    wp2DashboardJs.includes("Refreshing from REDCap…") &&
    wp2DashboardJs.includes("wp2RefreshEndpoint") &&
    wp2DashboardJs.includes("refreshCooldownUntil") &&
    wp2DashboardJs.includes("canRefreshData") &&
    wp2DashboardJs.includes("currentUserAssignedProjects") &&
    wp2DashboardJs.includes('"physio-hemab-wp2"') &&
    wp2Html.includes("Refresh data") &&
    wp2Html.includes("Last refreshed"),
  "Assigned-user manual REDCap refresh UI is incomplete or live snapshot listening is still enabled."
);

assert(
  wp2Html.includes('id="refreshProgressOverlay"') &&
    wp2Html.includes('id="refreshProgressElapsed"') &&
    wp2DashboardJs.includes("showRefreshProgress") &&
    wp2DashboardJs.includes("updateRefreshProgress") &&
    wp2DashboardJs.includes("hideRefreshProgress") &&
    wp2DashboardJs.includes("Refresh complete") &&
    wp2DashboardJs.includes("Workflow running") &&
    wp2Styles.includes(".refresh-progress-overlay") &&
    wp2Styles.includes(".refresh-progress-spinner") &&
    wp2Styles.includes("@keyframes refreshProgressSpin"),
  "Executive manual refresh progress experience is incomplete."
);

assert(
  firebaseConfigJs.includes("window.nhrcFirestore = db") &&
    wp2DashboardJs.includes("window.parent.nhrcFirestore"),
  "Same-origin authenticated Firestore bridge is missing."
);

assert(
  wp2DashboardJs.includes('collection("projects")') &&
    wp2DashboardJs.includes('doc("physio-hemab-wp2")') &&
    wp2DashboardJs.includes("wp2Snapshot"),
  "Native WP2 dashboard is not reading the project-scoped Firestore snapshot."
);

assert(
  snapshotPublisher.includes('PROJECT_CODE = "physio-hemab-wp2"') &&
    snapshotPublisher.includes("wp2Snapshot") &&
    snapshotPublisher.includes("MAX_SNAPSHOT_BYTES"),
  "Free-tier Firestore snapshot publisher is incomplete."
);

assert(
  nativeDeployScript.includes("src\\publish_firestore.py") &&
    !nativeDeployScript.includes("functions:secrets:set") &&
    !nativeDeployScript.includes("firebase deploy --only functions"),
  "Native deployment must use the free-tier Firestore snapshot path."
);

assert(
  syncPublishScript.includes("src\\sync.py") &&
    syncPublishScript.includes("src\\publish_firestore.py") &&
    syncPublishScript.includes("NHRC_PhysioHeMAB_WP2_SyncPublish"),
  "Repeatable WP2 sync-and-publish script is incomplete."
);

assert(
  autoRefreshInstaller.includes("New-TimeSpan -Minutes 5"),
  "Legacy five-minute task installer is unexpectedly missing; retain it only for rollback/reference."
);

assert(
  disableAutoRefreshScript.includes("Disable-ScheduledTask") &&
    disableAutoRefreshScript.includes("NHRC Physio-HeMAB WP2 - 5 Minute Sync"),
  "Legacy Windows five-minute task disable script is incomplete."
);

assert(
  !nativeDeployScript.includes("install-auto-refresh-task.ps1"),
  "Native deployment must not reinstall the legacy five-minute Windows task."
);

assert(
  cloudRefreshWorkflow.includes("workflow_dispatch:") &&
    cloudRefreshWorkflow.includes('cron: "0 20 * * *"') &&
    cloudRefreshWorkflow.includes('cron: "0 21 * * *"') &&
    cloudRefreshWorkflow.includes('ZoneInfo("Europe/London")') &&
    cloudRefreshWorkflow.includes("python src/sync.py all") &&
    cloudRefreshWorkflow.includes("python src/publish_firestore.py") &&
    cloudRefreshWorkflow.includes("PHYSIO_HEMAB_FIREBASE_SERVICE_ACCOUNT_JSON"),
  "Free GitHub Actions daily/manual refresh workflow is incomplete."
);

assert(
  githubRefreshSecretsScript.includes("gh secret set") &&
    githubRefreshSecretsScript.includes("PHYSIO_HEMAB_FIREBASE_SERVICE_ACCOUNT_JSON") &&
    !githubRefreshSecretsScript.includes("Write-Host $Value"),
  "GitHub refresh secret configuration script is incomplete or unsafe."
);

assert(
  cloudRefreshWorker.includes("accounts:lookup") &&
    cloudRefreshWorker.includes("assignedProjects") &&
    cloudRefreshWorker.includes('assignedProjects.includes("physio-hemab-wp2")') &&
    !cloudRefreshWorker.includes('!["administrator", "developer"].includes(role)') &&
    cloudRefreshWorker.includes("Only an active NHRC user assigned to Physio-HeMAB WP2") &&
    cloudRefreshWorker.includes("GITHUB_WORKFLOW") &&
    cloudRefreshWorker.includes("/dispatches") &&
    cloudRefreshWorker.includes("COOLDOWN_SECONDS") &&
    cloudRefreshWorkerConfig.includes('ALLOWED_ORIGIN = "https://nhrc-dashboard.web.app"'),
  "Free authenticated manual refresh worker is incomplete."
);

assert(
  refreshEndpointScript.includes("configure_refresh_endpoint.py") &&
    refreshEndpointScript.includes("--url") &&
    refreshEndpointConfigurator.includes('PROJECT_CODE = "physio-hemab-wp2"') &&
    refreshEndpointConfigurator.includes('"wp2RefreshEndpoint"') &&
    refreshEndpointConfigurator.includes("urlparse") &&
    deployFreeRefreshWorkerScript.includes("wrangler@latest secret put GITHUB_TOKEN") &&
    deployFreeRefreshWorkerScript.includes("configure-refresh-endpoint.ps1") &&
    deployFreeRefreshWorkerScript.includes("workers/subdomain") &&
    deployFreeRefreshWorkerScript.includes('"auth", "token"') &&
    deployFreeRefreshWorkerScript.includes("whoami") &&
    deployFreeRefreshWorkerScript.includes("Ensure-WorkersDevSubdomain") &&
    deployFreeRefreshWorkerScript.includes('"deploy", "--config", $WranglerConfig'),
  "Free refresh worker deployment/configuration helpers are incomplete."
);

[
  "enroll_name",
  "enroll_birthday",
  "enroll_tel",
  "enroll_address"
].forEach((sensitiveField) => {
  assert(
    !snapshotPublisher.includes('"' + sensitiveField + '"'),
    `Sensitive participant field must not be published to Firestore: ${sensitiveField}`
  );
});

[
  "PHYSIO_HEMAB_MAIN_REDCAP_API_URL=",
  "PHYSIO_HEMAB_MAIN_REDCAP_API_TOKEN=",
  "PHYSIO_HEMAB_DEVICES_REDCAP_API_URL=",
  "PHYSIO_HEMAB_DEVICES_REDCAP_API_TOKEN=",
  "PHYSIO_HEMAB_DB_HOST=",
  "PHYSIO_HEMAB_DB_PASSWORD="
].forEach((name) => {
  assert(envTemplate.includes(name), `Environment template missing: ${name}`);
});

assert(
  mainFieldMap.includes('"pid": 115') &&
    mainFieldMap.includes('"health_facility_enrollment"') &&
    mainFieldMap.includes('"case_report_form_complete"') && mainFieldMap.includes('"ad_call_number"') && mainFieldMap.includes('"ad_call_numb"') && mainFieldMap.includes('"ad_dc_interview"'),
  "Main REDCap field mapping is incomplete."
);

assert(
  devicesFieldMap.includes('"pid": 116') &&
    devicesFieldMap.includes('"device_sets"') &&
    devicesFieldMap.includes('"A10"') &&
    devicesFieldMap.includes('"B10"') &&
    devicesFieldMap.includes('"return_log_new"') &&
    devicesFieldMap.includes('"returned_a1"') &&
    devicesFieldMap.includes('"complete_b10"') &&
    devicesFieldMap.includes('"missings_b10"'),
  "Devices REDCap field mapping is incomplete."
);

assert(
  syncPy.includes("DEVICE_SET_SUFFIXES") &&
    syncPy.includes('f"distributed_{suffix}"') &&
    syncPy.includes('f"facility_{suffix}"') &&
    syncPy.includes('f"returned_{suffix}"') &&
    syncPy.includes('f"ret_facility_{suffix}"') &&
    syncPy.includes('f"complete_{suffix}"') &&
    syncPy.includes('f"missings_{suffix}"'),
  "Twenty-set device synchronization is incomplete."
);

assert(
  views.includes("return_log_new") &&
    views.includes("return_completeness_status") &&
    views.includes("missing_components") &&
    views.includes("'Sirigu Health Centre'"),
  "New device return/completeness reporting logic is incomplete."
);

assert(
  !views.includes("r.repeat_instrument = 'distribution_log'") &&
    !views.includes("r.repeat_instrument = 'return_log_new'") &&
    views.includes("NULLIF(r.payload ->> 'return_date', '') IS NOT NULL"),
  "Device reporting must support the live non-repeating REDCap record structure."
);

assert(
  wp2DashboardJs.includes('const hasReturns = returns.length > 0') &&
    wp2DashboardJs.includes('const hasComponentData = componentsExpected > 0') &&
    wp2DashboardJs.includes('No device returns recorded yet.') &&
    wp2DashboardJs.includes('No returned device sets are available to classify as complete or incomplete.') &&
    wp2DashboardJs.includes('"Component Completeness",\n              "—"'),
  "Device empty-state presentation is incomplete."
);

assert(
  wp2DashboardJs.includes("Mean Weekly Total Call Attempts per Participant") &&
    wp2DashboardJs.includes("Interview Held on Same Day") &&
    wp2DashboardJs.includes("Activity Diaries Recorded per Week") &&
    wp2DashboardJs.includes("Devices Returned by Facility") &&
    wp2DashboardJs.includes("Current Device Return Status") &&
    wp2DashboardJs.includes("Missing Components"),
  "Rachel feedback dashboard visuals are incomplete."
);

assert(
  schema.includes("CREATE SCHEMA IF NOT EXISTS physio_hemab_wp2") &&
    schema.includes("redcap_metadata") &&
    schema.includes("is_active"),
  "Physio-HeMAB WP2 PostgreSQL schema is incomplete."
);

[
  "vw_participants",
  "vw_activity_diaries",
  "vw_recruitment_by_facility",
  "vw_form_completion",
  "vw_device_distributions",
  "vw_device_returns",
  "vw_device_set_status",
  "vw_sync_status",
  "vw_recruitment_trend",
  "vw_facility_target_attainment",
  "vw_core_form_completion_by_participant",
  "vw_form_completion_by_facility",
  "vw_device_weekly_flow",
  "vw_device_component_completeness",
  "vw_return_window_options",
  "vw_device_overdue_scenarios",
  "vw_data_freshness",
  "vw_data_collector_work",
  "vw_data_collector_performance",
  "vw_data_quality_issues",
  "vw_overview_metrics"
].forEach((viewName) => {
  assert(views.includes(viewName), `Reporting view missing: ${viewName}`);
});

assert(
  syncPy.includes("MAIN_DASHBOARD_FIELDS") &&
    syncPy.includes("DEVICE_DASHBOARD_FIELDS") &&
    syncPy.includes("minimize_record"),
  "REDCap data minimisation is missing from the synchronizer."
);

[
  "enroll_name",
  "enroll_birthday",
  "enroll_tel",
  "enroll_address"
].forEach((sensitiveField) => {
  assert(
    !syncPy.includes('"' + sensitiveField + '"'),
    `Sensitive participant field must not be synchronized: ${sensitiveField}`
  );
});

assert(
  compose.includes("postgres:16-alpine") &&
    compose.includes("physio-hemab-wp2-postgres"),
  "Local PostgreSQL service configuration is missing."
);

assert(wp2Html.includes('id="kpiDetailsDialog"') && wp2DashboardJs.includes("function kpiDetailData") && wp2DashboardJs.includes("function deviceEventMatches") && wp2DashboardJs.includes("View records") && snapshotPublisher.includes("latestReturnCollector"), "KPI tracing and device filters are incomplete.");
console.log("Physio-HeMAB WP2 structural validation passed.");
