/**
 * Built-in Prometheus metrics registry.
 * Subscribes to diagnostic events and exposes /metrics endpoint.
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { onDiagnosticEvent, type DiagnosticEventPayload } from "./diagnostic-events.js";

// Simple counter type
type Counter = {
  labels: Record<string, string>;
  value: number;
};

// Simple histogram buckets (matching common Prometheus defaults)
const DURATION_BUCKETS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];
const TOKEN_BUCKETS = [100, 500, 1000, 2000, 4000, 8000, 16000, 32000, 64000, 128000];

type HistogramData = {
  labels: Record<string, string>;
  buckets: Map<number, number>;
  sum: number;
  count: number;
};

// In-memory metrics storage
const counters = new Map<string, Counter[]>();
const histograms = new Map<string, HistogramData[]>();

// Gateway start time for uptime metric
let gatewayStartTime = 0;

function getOrCreateCounter(name: string, labels: Record<string, string>): Counter {
  const existing = counters.get(name) ?? [];
  const labelKey = JSON.stringify(labels);
  let counter = existing.find((c) => JSON.stringify(c.labels) === labelKey);
  if (!counter) {
    counter = { labels, value: 0 };
    existing.push(counter);
    counters.set(name, existing);
  }
  return counter;
}

function getOrCreateHistogram(
  name: string,
  labels: Record<string, string>,
  buckets: number[],
): HistogramData {
  const existing = histograms.get(name) ?? [];
  const labelKey = JSON.stringify(labels);
  let histogram = existing.find((h) => JSON.stringify(h.labels) === labelKey);
  if (!histogram) {
    histogram = {
      labels,
      buckets: new Map(buckets.map((b) => [b, 0])),
      sum: 0,
      count: 0,
    };
    existing.push(histogram);
    histograms.set(name, existing);
  }
  return histogram;
}

function incrementCounter(name: string, labels: Record<string, string>, value = 1) {
  const counter = getOrCreateCounter(name, labels);
  counter.value += value;
}

function observeHistogram(
  name: string,
  labels: Record<string, string>,
  value: number,
  buckets: number[],
) {
  const histogram = getOrCreateHistogram(name, labels, buckets);
  histogram.sum += value;
  histogram.count += 1;
  for (const bucket of buckets) {
    if (value <= bucket) {
      histogram.buckets.set(bucket, (histogram.buckets.get(bucket) ?? 0) + 1);
    }
  }
}

function handleDiagnosticEvent(event: DiagnosticEventPayload) {
  switch (event.type) {
    case "model.usage": {
      const labels = {
        provider: event.provider ?? "unknown",
        model: event.model ?? "unknown",
        channel: event.channel ?? "unknown",
      };
      if (event.usage.input) {
        incrementCounter("moltbot_tokens_total", { ...labels, type: "input" }, event.usage.input);
      }
      if (event.usage.output) {
        incrementCounter("moltbot_tokens_total", { ...labels, type: "output" }, event.usage.output);
      }
      if (event.usage.cacheRead) {
        incrementCounter(
          "moltbot_tokens_total",
          { ...labels, type: "cache_read" },
          event.usage.cacheRead,
        );
      }
      if (event.usage.cacheWrite) {
        incrementCounter(
          "moltbot_tokens_total",
          { ...labels, type: "cache_write" },
          event.usage.cacheWrite,
        );
      }
      if (event.costUsd !== undefined) {
        incrementCounter("moltbot_cost_usd_total", labels, event.costUsd);
      }
      if (event.durationMs !== undefined) {
        observeHistogram("moltbot_llm_duration_ms", labels, event.durationMs, DURATION_BUCKETS);
      }
      if (event.context?.used !== undefined) {
        observeHistogram(
          "moltbot_context_tokens",
          { ...labels, metric: "used" },
          event.context.used,
          TOKEN_BUCKETS,
        );
      }
      break;
    }

    case "webhook.received": {
      incrementCounter("moltbot_webhook_received_total", {
        channel: event.channel,
        type: event.updateType ?? "unknown",
      });
      break;
    }

    case "webhook.processed": {
      incrementCounter("moltbot_webhook_processed_total", {
        channel: event.channel,
        type: event.updateType ?? "unknown",
      });
      if (event.durationMs !== undefined) {
        observeHistogram(
          "moltbot_webhook_duration_ms",
          { channel: event.channel },
          event.durationMs,
          DURATION_BUCKETS,
        );
      }
      break;
    }

    case "webhook.error": {
      incrementCounter("moltbot_webhook_errors_total", {
        channel: event.channel,
        type: event.updateType ?? "unknown",
      });
      break;
    }

    case "message.queued": {
      incrementCounter("moltbot_messages_queued_total", {
        channel: event.channel ?? "unknown",
        source: event.source,
      });
      if (event.queueDepth !== undefined) {
        observeHistogram(
          "moltbot_queue_depth",
          { channel: event.channel ?? "unknown" },
          event.queueDepth,
          [1, 2, 5, 10, 20, 50, 100],
        );
      }
      break;
    }

    case "message.processed": {
      incrementCounter("moltbot_messages_processed_total", {
        channel: event.channel,
        outcome: event.outcome,
      });
      if (event.durationMs !== undefined) {
        observeHistogram(
          "moltbot_message_duration_ms",
          { channel: event.channel, outcome: event.outcome },
          event.durationMs,
          DURATION_BUCKETS,
        );
      }
      break;
    }

    case "session.state": {
      incrementCounter("moltbot_session_state_transitions_total", {
        from: event.prevState ?? "none",
        to: event.state,
      });
      break;
    }

    case "session.stuck": {
      incrementCounter("moltbot_session_stuck_total", { state: event.state });
      observeHistogram(
        "moltbot_session_stuck_age_ms",
        { state: event.state },
        event.ageMs,
        [1000, 5000, 10000, 30000, 60000, 120000, 300000],
      );
      break;
    }

    case "queue.lane.enqueue": {
      incrementCounter("moltbot_lane_enqueue_total", { lane: event.lane });
      break;
    }

    case "queue.lane.dequeue": {
      incrementCounter("moltbot_lane_dequeue_total", { lane: event.lane });
      if (event.waitMs !== undefined) {
        observeHistogram(
          "moltbot_lane_wait_ms",
          { lane: event.lane },
          event.waitMs,
          DURATION_BUCKETS,
        );
      }
      break;
    }

    case "run.attempt": {
      incrementCounter("moltbot_run_attempts_total", {
        attempt: String(event.attempt),
      });
      break;
    }

    case "quota.alert": {
      incrementCounter("moltbot_quota_alerts_total", {
        provider: event.provider,
        level: event.level,
        window: event.window,
      });
      break;
    }
  }
}

function formatLabels(labels: Record<string, string>): string {
  const pairs = Object.entries(labels)
    .map(([k, v]) => `${k}="${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`)
    .join(",");
  return pairs ? `{${pairs}}` : "";
}

function formatPrometheusMetrics(): string {
  const lines: string[] = [];

  // Uptime gauge
  if (gatewayStartTime > 0) {
    lines.push("# HELP moltbot_uptime_seconds Gateway uptime in seconds");
    lines.push("# TYPE moltbot_uptime_seconds gauge");
    lines.push(`moltbot_uptime_seconds ${Math.floor((Date.now() - gatewayStartTime) / 1000)}`);
    lines.push("");
  }

  // Counters
  for (const [name, values] of counters) {
    lines.push(`# HELP ${name} Counter metric`);
    lines.push(`# TYPE ${name} counter`);
    for (const { labels, value } of values) {
      lines.push(`${name}${formatLabels(labels)} ${value}`);
    }
    lines.push("");
  }

  // Histograms
  for (const [name, values] of histograms) {
    lines.push(`# HELP ${name} Histogram metric`);
    lines.push(`# TYPE ${name} histogram`);
    for (const { labels, buckets, sum, count } of values) {
      const sortedBuckets = [...buckets.entries()].toSorted((a, b) => a[0] - b[0]);
      let cumulative = 0;
      for (const [le, bucketCount] of sortedBuckets) {
        cumulative += bucketCount;
        lines.push(`${name}_bucket${formatLabels({ ...labels, le: String(le) })} ${cumulative}`);
      }
      lines.push(`${name}_bucket${formatLabels({ ...labels, le: "+Inf" })} ${count}`);
      lines.push(`${name}_sum${formatLabels(labels)} ${sum}`);
      lines.push(`${name}_count${formatLabels(labels)} ${count}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

let unsubscribe: (() => void) | null = null;

/**
 * Start the Prometheus metrics collector.
 * Subscribes to diagnostic events and accumulates metrics.
 */
export function startPrometheusMetrics(): void {
  if (unsubscribe) {
    return;
  }
  gatewayStartTime = Date.now();
  unsubscribe = onDiagnosticEvent(handleDiagnosticEvent);
}

/**
 * Stop the Prometheus metrics collector.
 */
export function stopPrometheusMetrics(): void {
  if (unsubscribe) {
    unsubscribe();
    unsubscribe = null;
  }
}

/**
 * Reset all metrics (for testing).
 */
export function resetPrometheusMetricsForTest(): void {
  counters.clear();
  histograms.clear();
  gatewayStartTime = 0;
}

/**
 * Handle HTTP request for /metrics endpoint.
 * Returns true if the request was handled.
 */
export function handleMetricsHttpRequest(req: IncomingMessage, res: ServerResponse): boolean {
  return handleMetricsHttpRequestWithOptions(req, res, {});
}

export function handleMetricsHttpRequestWithOptions(
  req: IncomingMessage,
  res: ServerResponse,
  opts: { enabled?: boolean },
): boolean {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname !== "/metrics") {
    return false;
  }

  if (opts.enabled === false) {
    res.statusCode = 403;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end("Forbidden");
    return true;
  }

  if (req.method !== "GET") {
    res.statusCode = 405;
    res.setHeader("Allow", "GET");
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end("Method Not Allowed");
    return true;
  }

  const metrics = formatPrometheusMetrics();
  res.statusCode = 200;
  res.setHeader("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
  res.end(metrics);
  return true;
}
