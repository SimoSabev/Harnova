// Core types — re-exported from the contract so consumers need no second import
export type { MemoryBasis, MemoryKind } from "@mandat/contract";
export type { MemoryScope, MemorySource, MemoryStatus, MemoryItem, MemoryNote, MemoryPatch, MemorySearch, MemoryProvenance, MemoryReach, MemoryShare } from "@mandat/contract";

// Text utilities
export { estimateTokens, terms, normalizeKey, similarity, entitiesOf, KNOWN_TOOLS } from "./text.js";

// Policy / ingestion
export { scanMemory, initialStatus, rememberLines, memoryFromNotes, usedFromNotes, NOTES_HINT } from "./policy.js";
export type { ScanReason, ScanResult } from "./policy.js";

// Core (frozen memory)
export { renderCore, memoryBlock, coreOrder, shortId, TRIALS_MAX, DUP_LINE } from "./core.js";
export type { Core, MemoryBlock } from "./core.js";

// Recall (search + visibility)
export { searchMemory, visible, searchAll } from "./recall.js";
export type { Hit, RecallOptions, Why } from "./recall.js";

// Consolidation
export { conflictsWith, consolidationPlan } from "./consolidate.js";
export type { ConsolidationPlan } from "./consolidate.js";

// Graph + temporal
export { memoryGraph } from "./graph.js";
export { memoryAsOf, namedInText, staleAgainstRepo } from "./temporal.js";
export type { RepoFacts, StaleMemory, TimedEvent } from "./temporal.js";
export type { GraphEdge, GraphNode, MemoryGraph, NodeType } from "./graph.js";

// Metrics
export { memoryTokens, usageSummary } from "./metrics.js";
export type { UsageSummary } from "./metrics.js";

// Store (persistence)
export { addMemory, applyConsolidation, deleteMemory, loadMemory, loopStats, markUsed, memoryExposures, memoryHistory, patchMemory, recordCitations, recordExposures, recordOutcome, recordSessionCitations, recordUsage, usageRows, learnLessons, writeEpisode, applyUtility, medianAttempts, utilityOfItems, saveAblation, latestAblation, runSleep, undoSleep, listSleeps, applyReflection } from "./store.js";
export type { Actor, AddResult, Exposure, ExposureSlot, LearnOutcome, LoopStats, MemoryEvent, MemorySql, PatchResult, SleepCounts, SleepRow, UtilityChange } from "./store.js";

// ML3: utility and the moves it makes
export { CITED, HALF_LIFE_DAYS, UNCITED, effectOf, nextStatus, utilityOf } from "./utility.js";
export type { ExposureFact, Transition, Utility } from "./utility.js";
export { compareAblation } from "./ablation.js";

// ML4: the night sleep
export { GENERALIZE_MIN, applySleepPlan, causeClass, goldenGate, sleepPlan } from "./sleep.js";
export type { Generalization, SleepContext, SleepMove, SleepPlan, SleepPlanner } from "./sleep.js";

// Learning from the verdict (ML2)
export { ATTEMPT_CAP, DAY_CAP, anchorOf, capped, episodeText, fromAgent, fromLabel, fromPair, fromVerdict, screenAgentNotes, trialShown } from "./learn.js";
export type { Anchor, AttemptFacts, Candidate, LearnRefusal } from "./learn.js";

// ML5: the model reflector behind a bench gate
export { REFLECTOR_SCENARIO, parseReflection, reflectionCandidates, reflectorEnabled, reflectorInput } from "./reflector.js";
export type { Reflection, ReflectorCandidate } from "./reflector.js";

// D-963, D-964: the reach ladder and sharing with a digest (docs/prd/memory-shared.md)
export { reachOf, receiveShared, revocationPlan, shareCheck, shareDigest } from "./share.js";
export type { ShareAsk, ShareRefusal } from "./share.js";
