import { html, nothing } from "lit";

import type {
  TrackerStats,
  ModelTrackerEntry,
  ToolTrackerEntry,
  CompactionEvent,
  MemorySearchEvent,
} from "../controllers/trackers";

export type TrackersProps = {
  loading: boolean;
  error: string | null;
  stats: TrackerStats | null;
  models: Record<string, ModelTrackerEntry>;
  tools: Record<string, ToolTrackerEntry>;
  compactionEvents: CompactionEvent[];
  memoryEvents: MemorySearchEvent[];
  activeSection: "overview" | "models" | "tools" | "compaction" | "memory";
  onSectionChange: (section: TrackersProps["activeSection"]) => void;
  onRefresh: () => void;
};

function formatPercent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms.toFixed(0)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function formatTimestamp(ts: number | null): string {
  if (!ts) return "Never";
  const date = new Date(ts);
  return date.toLocaleString();
}

function formatTimeAgo(ts: number | null): string {
  if (!ts) return "never";
  const now = Date.now();
  const diff = now - ts;
  if (diff < 60_000) return "just now";
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86400_000) return `${Math.floor(diff / 3600_000)}h ago`;
  return `${Math.floor(diff / 86400_000)}d ago`;
}

function renderOverview(props: TrackersProps) {
  const stats = props.stats;
  if (!stats) {
    return html`<div class="muted">No tracker data available.</div>`;
  }

  return html`
    <div class="grid grid-cols-2">
      <button
        class="card clickable"
        @click=${() => props.onSectionChange("models")}
        style="text-align: left; cursor: pointer;"
      >
        <div class="card-title">Model Performance</div>
        <div class="card-sub">Error-driven model selection and reliability tracking.</div>
        <div class="row" style="margin-top: 12px; gap: 12px;">
          <div class="stat">
            <div class="stat-label">Models</div>
            <div class="stat-value">${stats.modelPerformance.models}</div>
          </div>
          <div class="stat">
            <div class="stat-label">Total Queries</div>
            <div class="stat-value">${stats.modelPerformance.totalQueries.toLocaleString()}</div>
          </div>
        </div>
      </button>

      <button
        class="card clickable"
        @click=${() => props.onSectionChange("tools")}
        style="text-align: left; cursor: pointer;"
      >
        <div class="card-title">Tool Execution</div>
        <div class="card-sub">Success rates and duration tracking for agent tools.</div>
        <div class="row" style="margin-top: 12px; gap: 12px;">
          <div class="stat">
            <div class="stat-label">Tools</div>
            <div class="stat-value">${stats.toolExecution.tools}</div>
          </div>
          <div class="stat">
            <div class="stat-label">Executions</div>
            <div class="stat-value">${stats.toolExecution.totalExecutions.toLocaleString()}</div>
          </div>
        </div>
      </button>

      <button
        class="card clickable"
        @click=${() => props.onSectionChange("compaction")}
        style="text-align: left; cursor: pointer;"
      >
        <div class="card-title">Compaction Quality</div>
        <div class="card-sub">Session transcript compression metrics.</div>
        <div class="row" style="margin-top: 12px; gap: 12px;">
          <div class="stat">
            <div class="stat-label">Compactions</div>
            <div class="stat-value">${stats.compactionQuality.events.toLocaleString()}</div>
          </div>
        </div>
      </button>

      <button
        class="card clickable"
        @click=${() => props.onSectionChange("memory")}
        style="text-align: left; cursor: pointer;"
      >
        <div class="card-title">Memory Search</div>
        <div class="card-sub">Vector search performance and relevance.</div>
        <div class="row" style="margin-top: 12px; gap: 12px;">
          <div class="stat">
            <div class="stat-label">Searches</div>
            <div class="stat-value">${stats.memorySearch.events.toLocaleString()}</div>
          </div>
        </div>
      </button>
    </div>
  `;
}

function renderModels(props: TrackersProps) {
  const entries = Object.values(props.models).sort(
    (a, b) => b.totalRequests - a.totalRequests,
  );

  if (entries.length === 0) {
    return html`<div class="muted">No model data recorded yet.</div>`;
  }

  return html`
    <div class="list">
      ${entries.map(
        (model) => html`
          <div class="list-item">
            <div class="list-main">
              <div class="list-title">${model.modelId}</div>
              <div class="list-sub">
                ${model.totalRequests.toLocaleString()} requests · Last:
                ${formatTimeAgo(model.lastRequestAt)}
              </div>
            </div>
            <div class="list-meta">
              <div class="row" style="gap: 16px;">
                <div class="stat">
                  <div
                    class="stat-value ${model.overallSuccessRate >= 0.95
                      ? "success"
                      : model.overallSuccessRate >= 0.8
                        ? "warn"
                        : "danger"}"
                  >
                    ${formatPercent(model.overallSuccessRate)}
                  </div>
                  <div class="stat-label">Success</div>
                </div>
                <div class="stat">
                  <div class="stat-value">${formatPercent(model.reliabilityScore)}</div>
                  <div class="stat-label">Reliability</div>
                </div>
                <div class="stat">
                  <div class="stat-value">${formatDuration(model.avgLatencyMs)}</div>
                  <div class="stat-label">Avg Latency</div>
                </div>
                ${model.consecutiveFailures > 0
                  ? html`
                      <div class="stat">
                        <div class="stat-value danger">${model.consecutiveFailures}</div>
                        <div class="stat-label">Consec. Fails</div>
                      </div>
                    `
                  : nothing}
              </div>
            </div>
          </div>
        `,
      )}
    </div>
  `;
}

function renderTools(props: TrackersProps) {
  const entries = Object.values(props.tools).sort(
    (a, b) => b.totalExecutions - a.totalExecutions,
  );

  if (entries.length === 0) {
    return html`<div class="muted">No tool execution data recorded yet.</div>`;
  }

  return html`
    <div class="list">
      ${entries.map(
        (tool) => html`
          <div class="list-item">
            <div class="list-main">
              <div class="list-title mono">${tool.toolName}</div>
              <div class="list-sub">
                ${tool.totalExecutions.toLocaleString()} executions
                ${tool.failureCount > 0
                  ? html`· <span class="danger">${tool.failureCount} failures</span>`
                  : nothing}
              </div>
            </div>
            <div class="list-meta">
              <div class="row" style="gap: 16px;">
                <div class="stat">
                  <div
                    class="stat-value ${tool.successRate >= 0.95
                      ? "success"
                      : tool.successRate >= 0.8
                        ? "warn"
                        : "danger"}"
                  >
                    ${formatPercent(tool.successRate)}
                  </div>
                  <div class="stat-label">Success</div>
                </div>
                <div class="stat">
                  <div class="stat-value">${formatDuration(tool.avgDurationMs)}</div>
                  <div class="stat-label">Avg Duration</div>
                </div>
              </div>
            </div>
          </div>
        `,
      )}
    </div>
  `;
}

function renderCompaction(props: TrackersProps) {
  const events = props.compactionEvents;

  if (events.length === 0) {
    return html`<div class="muted">No compaction events recorded yet.</div>`;
  }

  return html`
    <div class="list">
      ${events.map(
        (evt) => html`
          <div class="list-item">
            <div class="list-main">
              <div class="list-title mono">${evt.sessionId}</div>
              <div class="list-sub">${formatTimestamp(evt.timestamp)}</div>
            </div>
            <div class="list-meta">
              <div class="row" style="gap: 16px;">
                <div class="stat">
                  <div class="stat-value">${evt.originalTokens.toLocaleString()}</div>
                  <div class="stat-label">Original</div>
                </div>
                <div class="stat">
                  <div class="stat-value">${evt.compactedTokens.toLocaleString()}</div>
                  <div class="stat-label">Compacted</div>
                </div>
                <div class="stat">
                  <div class="stat-value success">${formatPercent(evt.compressionRatio)}</div>
                  <div class="stat-label">Ratio</div>
                </div>
              </div>
            </div>
          </div>
        `,
      )}
    </div>
  `;
}

function renderMemory(props: TrackersProps) {
  const events = props.memoryEvents;

  if (events.length === 0) {
    return html`<div class="muted">No memory search events recorded yet.</div>`;
  }

  return html`
    <div class="list">
      ${events.map(
        (evt) => html`
          <div class="list-item">
            <div class="list-main">
              <div class="list-title">${evt.query.slice(0, 80)}${evt.query.length > 80 ? "…" : ""}</div>
              <div class="list-sub">${formatTimestamp(evt.timestamp)}</div>
            </div>
            <div class="list-meta">
              <div class="row" style="gap: 16px;">
                <div class="stat">
                  <div class="stat-value">${evt.resultsCount}</div>
                  <div class="stat-label">Results</div>
                </div>
                <div class="stat">
                  <div class="stat-value">${evt.topScore.toFixed(3)}</div>
                  <div class="stat-label">Top Score</div>
                </div>
                <div class="stat">
                  <div class="stat-value">${formatDuration(evt.durationMs)}</div>
                  <div class="stat-label">Duration</div>
                </div>
              </div>
            </div>
          </div>
        `,
      )}
    </div>
  `;
}

export function renderTrackers(props: TrackersProps) {
  const sectionTabs = [
    { id: "overview" as const, label: "Overview" },
    { id: "models" as const, label: "Models" },
    { id: "tools" as const, label: "Tools" },
    { id: "compaction" as const, label: "Compaction" },
    { id: "memory" as const, label: "Memory" },
  ];

  return html`
    <section class="card">
      <div class="row" style="justify-content: space-between; margin-bottom: 16px;">
        <div class="row" style="gap: 8px; flex-wrap: wrap;">
          ${sectionTabs.map(
            (tab) => html`
              <button
                class="btn btn--sm ${props.activeSection === tab.id ? "active" : ""}"
                @click=${() => props.onSectionChange(tab.id)}
              >
                ${tab.label}
              </button>
            `,
          )}
        </div>
        <button class="btn" ?disabled=${props.loading} @click=${props.onRefresh}>
          ${props.loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      ${props.error
        ? html`<div class="callout danger" style="margin-bottom: 16px;">${props.error}</div>`
        : nothing}

      <div>
        ${props.activeSection === "overview"
          ? renderOverview(props)
          : props.activeSection === "models"
            ? renderModels(props)
            : props.activeSection === "tools"
              ? renderTools(props)
              : props.activeSection === "compaction"
                ? renderCompaction(props)
                : renderMemory(props)}
      </div>
    </section>
  `;
}
