import { ensureGrantModulesReady } from "../hq/grantModuleBootstrap";
import { ensurePeopleTables } from "../hq/peopleSchema";
import { ensureOperationsTables } from "../hq/operationsSchema";
import { ensureDashboardTables } from "../hq/dashboardSchema";
import { ensureSoftwareDivisionTables } from "../hq/softwareDivisionSchema";
import { ensureDeveloperAuditTables } from "../hq/hqDeveloperAudit";
import { ensureExecutiveBriefingsTable, getOrGenerateDailyBriefing } from "../hq/executiveBriefings";
import { ensureBoardPortalTables } from "../hq/boardPortalSchema";
import { ensureHqAuditTables } from "../hq/hqAuditLog";
import { ensureWarehouseTables } from "../hq/analyticsWarehouseSchema";
import { ensureWorkflowTables } from "../hq/workflowEngineSchema";
import { ensureBackupTables } from "../hq/hqBackupService";
import { ensureSecuritySessionTables } from "../hq/hqSecuritySessions";
import { ensureProgramModuleTables } from "../hq/programsSchema";
import { ensureEnterpriseReadinessSeed } from "../hq/enterpriseReadinessSeed";
import { ensureNotificationQueueTables } from "../hq/notificationQueue";
import { ensureCommunicationsTables } from "../hq/communicationsSchema";
import { ensureDocumentTables } from "../hq/documentsSchema";
import { ensureHqFileRegistry } from "../hq/hqFileStorage";
import { purgeGrantDevSeedData } from "../hq/grantProductionCleanup";
import { purgeHqSampleData } from "../hq/hqProductionCleanup";
import { purgeWorkflowDemoData } from "../hq/workflowProductionCleanup";
import { ensureGrantWriterTables } from "../hq/grantWriterEngine";
import { ensureAuraMemoryTables } from "../hq/auraMemory";
import { ensureKnowledgeBaseTables } from "../hq/knowledgeBaseEngine";
import { ensureAuraTrustTables } from "../hq/auraFounderTrustEngine";
import { ensureTechCommandTables } from "../hq/auraTechnicalCommandEngine";
import { ensureProactiveIntelligenceTables } from "../hq/auraProactiveIntelligence";
import { ensureEnterpriseBrainTables } from "../hq/auraEnterpriseBrain";
import { logOpenAiConfigAtBoot } from "../lib/openaiConfig";
import { ensureMissionControlTables } from "../hq/missionControlSchema";
import { initGoogleOAuth } from "../monolith/googleOAuth";
import { initLegacyMonolithDb, type FounderSeedConfig } from "../monolith/legacyDbBootstrap";

/** Initialize legacy SQLite schema, seeds, and all HQ module tables. */
export async function initializeHqModules(founder: FounderSeedConfig): Promise<void> {
  await initLegacyMonolithDb(founder);
  await ensureGrantModulesReady();
  await ensureGrantWriterTables();
  logOpenAiConfigAtBoot();
  await purgeGrantDevSeedData().catch((e) => console.warn("Grant dev_seed purge skipped:", e?.message));
  await purgeHqSampleData().catch((e) => console.warn("HQ sample data purge skipped:", e?.message));
  await purgeWorkflowDemoData().catch((e) => console.warn("Workflow demo purge skipped:", e?.message));
  await ensurePeopleTables();
  await ensureOperationsTables();
  await ensureMissionControlTables();
  await ensureDashboardTables();
  await ensureSoftwareDivisionTables();
  await ensureDeveloperAuditTables();
  await ensureExecutiveBriefingsTable();
  await ensureBoardPortalTables();
  await ensureHqAuditTables();
  await ensureWarehouseTables();
  await ensureWorkflowTables();
  await ensureProgramModuleTables();
  await ensureEnterpriseReadinessSeed();
  await ensureNotificationQueueTables();
  await ensureCommunicationsTables();
  await ensureDocumentTables();
  await ensureHqFileRegistry();
  try {
    const { runDocumentPersistenceLockdown } = await import("../hq/documentPersistenceEngine");
    const persist = await runDocumentPersistenceLockdown({ actorEmail: "system@ifcdc.org" });
    console.log(
      `Document persistence: configured=${String(persist.persistentStorageConfigured)} disk=${String(persist.ifcdcDataDirPersistent)}`
    );
  } catch (e) {
    console.warn("Document persistence lockdown skipped:", (e as Error)?.message);
  }
  await ensureBackupTables();
  await ensureSecuritySessionTables();
  await ensureAuraMemoryTables();
  await ensureKnowledgeBaseTables();
  await ensureAuraTrustTables();
  await ensureTechCommandTables();
  await ensureProactiveIntelligenceTables();
  await ensureEnterpriseBrainTables();
  const { ensureIntakeMedicalTables } = await import("../hq/intakeMedicalBillingEngine");
  await ensureIntakeMedicalTables();
  const { ensureHqIntakeTables } = await import("../hq/hqIntakeEngine");
  await ensureHqIntakeTables();
  const { ensureAuraBrainV1Tables } = await import("../hq/auraEnterpriseBrainV1");
  await ensureAuraBrainV1Tables();
  const { ensureExecutiveDecisionIntelligenceTables } = await import("../hq/auraExecutiveDecisionIntelligence");
  await ensureExecutiveDecisionIntelligenceTables();
  const { ensureEnterpriseOsTables } = await import("../hq/auraEnterpriseOs4");
  await ensureEnterpriseOsTables();
  const { ensureAuraSoftwareEngineeringTables } = await import("../hq/auraSoftwareEngineeringSchema");
  await ensureAuraSoftwareEngineeringTables();
  const { ensureEnterpriseOps5Tables } = await import("../hq/auraEnterpriseOs5");
  await ensureEnterpriseOps5Tables();
  const { ensureEnterpriseReadinessCertificationTables } = await import("../hq/enterpriseReadinessCertificationEngine");
  await ensureEnterpriseReadinessCertificationTables();
  const { ensureAutonomousOperationsTables } = await import("../hq/auraAutonomousOperations");
  await ensureAutonomousOperationsTables();
  const { ensureAuraExecutiveTaskTables } = await import("../hq/auraExecutiveTaskSchema");
  await ensureAuraExecutiveTaskTables();
  const { ensureEducationTables } = await import("../hq/educationSchema");
  await ensureEducationTables();
  const { startAuraExecutiveTaskScheduler } = await import("../hq/auraExecutiveTaskScheduler");
  startAuraExecutiveTaskScheduler();
  const { maybeRepairEvidenceOnBoot } = await import("../hq/auraExecutiveTaskEvidenceRepair");
  void maybeRepairEvidenceOnBoot();
  const { ensureIntellectualPropertyTables, startIntellectualPropertyScheduler } = await import("../hq/intellectualPropertyEngine");
  await ensureIntellectualPropertyTables();
  startIntellectualPropertyScheduler();
  // Deferred code index refresh (never blocks boot).
  setTimeout(() => {
    void import("../hq/auraCodeIndexEngine")
      .then(({ refreshCodeIndex }) => refreshCodeIndex({ preferLocal: true }))
      .then((r) => {
        if (r) console.log(`AURA SE code index: ${r.message}`);
      })
      .catch((e) => console.warn("AURA SE code index skipped:", e?.message));
  }, 150_000);
  // Build AURA's institutional knowledge base from live HQ data. Deferred so
  // dashboard reads are not blocked at boot; embedding controlled by env flag.
  setTimeout(() => {
    import("../hq/knowledgeBaseEngine")
      .then(({ syncKnowledgeBaseFromHq }) =>
        syncKnowledgeBaseFromHq({ embed: process.env.AURA_KB_AUTOEMBED !== "false" })
      )
      .then((r) => {
        if (r) console.log(`AURA knowledge base sync: ingested ${r.ingested}, skipped ${r.skipped}`);
      })
      .catch((e) => console.warn("Knowledge base boot sync skipped:", e?.message));
  }, 90_000);
  // Proactive intelligence — meaningful Founder alerts only (deduped). Deferred.
  setTimeout(() => {
    import("../hq/auraProactiveIntelligence")
      .then(({ evaluateAndEmitProactiveAlerts }) =>
        evaluateAndEmitProactiveAlerts({ notifyFounderChannels: false, includeFundingAlerts: false })
      )
      .then((r) => {
        if (r) console.log(`AURA proactive scan: evaluated=${r.evaluated} emitted=${r.emitted}`);
      })
      .catch((e) => console.warn("AURA proactive scan skipped:", e?.message));
  }, 120_000);
  getOrGenerateDailyBriefing().catch((e) => console.warn("Morning briefing generation skipped:", e?.message));
  await initGoogleOAuth();
  // Timers stay. Immediate Grants.gov / pipeline / scoring work does not run on deploy restart.
  Promise.all([
    import("../hq/fundingBootGate"),
    import("../hq/grantFeedConnectors"),
    import("../hq/grantIntelligenceEngine"),
    import("../hq/grantFundingPipelineEngine"),
  ])
    .then(([gate, feeds, intelligence, pipeline]) => {
      gate.startScheduledFundingJobs({
        syncGrantFeeds: () => feeds.syncGrantFeeds(),
        scheduleGrantIntelligenceSync: intelligence.scheduleGrantIntelligenceSync,
        runGrantIntelligenceSync: () => intelligence.runGrantIntelligenceSync(),
        enrichAllOpportunities: intelligence.enrichAllOpportunities,
        scheduleLivePipelineSync: pipeline.scheduleLivePipelineSync,
        runLivePipelineSync: () => pipeline.runLivePipelineSync(),
      });
    })
    .catch((e) => console.warn("Funding scheduler skipped:", e?.message));
  import("../hq/privateFoundationIntegration")
    .then(({ scheduleCfnjPublicDiscovery, isCfnjPublicSyncEnabled }) => {
      if (isCfnjPublicSyncEnabled()) scheduleCfnjPublicDiscovery();
    })
    .catch((e) => console.warn("CFNJ public discovery scheduler skipped:", (e as Error)?.message));
  if (process.env.NODE_ENV === "production") {
    import("../hq/twilioIntegrationEngine")
      .then(({ syncTwilioWebhooksIfNeeded }) => syncTwilioWebhooksIfNeeded())
      .then((result) => {
        if (result?.synced) console.log(`Twilio startup webhook sync: ${result.message}`);
      })
      .catch((e) => console.warn("Twilio webhook sync skipped:", e?.message));
    import("../hq/auraReceptionistSession")
      .then(({ ensureReceptionistSessionTable }) => ensureReceptionistSessionTable())
      .catch((e) => console.warn("AURA receptionist session table skipped:", e?.message));
  }

  // Build 56 — deferred Integration Hub startup verification (never blocks boot).
  setTimeout(() => {
    void import("../hq/integrationHealthDashboard")
      .then(({ verifyIntegrationsOnStartup }) => verifyIntegrationsOnStartup())
      .catch((e) => console.warn("Integrations startup verification skipped:", e?.message));
  }, 45_000);

  // Executive Action Engine — continuous integration recovery + Founder alerts.
  import("../hq/enterpriseMonitoringEngine")
    .then(({ scheduleEnterpriseMonitoringWatchdog }) => scheduleEnterpriseMonitoringWatchdog())
    .catch((e) => console.warn("Enterprise monitoring watchdog skipped:", e?.message));

  setTimeout(() => {
    void import("../hq/auraCapitalIntelligence")
      .then(({ isCapitalModuleEnabled, ensureAuraCapitalTables, startCapitalSignalMonitor }) => {
        if (!isCapitalModuleEnabled()) {
          console.log("AURA Capital Intelligence: AURA_CAPITAL_ENABLED=false — init/monitor skipped (live trading still hard-blocked)");
          return;
        }
        return ensureAuraCapitalTables()
          .then(() => startCapitalSignalMonitor())
          .then(() => console.log("AURA Capital Intelligence: in-process paper monitor started (live trading DISABLED)"));
      })
      .catch((e) => console.warn("AURA Capital monitor skipped:", e?.message));
  }, 80_000);

  console.log("IFCDC HQ database and modules initialized");
}
