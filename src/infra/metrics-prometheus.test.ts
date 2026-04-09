import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  startPrometheusMetrics,
  stopPrometheusMetrics,
  resetPrometheusMetricsForTest,
  handleMetricsHttpRequest,
  handleMetricsHttpRequestWithOptions,
} from "./metrics-prometheus.js";
import { emitDiagnosticEvent, resetDiagnosticEventsForTest } from "./diagnostic-events.js";

describe("metrics-prometheus", () => {
  beforeEach(() => {
    resetPrometheusMetricsForTest();
    resetDiagnosticEventsForTest();
    startPrometheusMetrics();
  });

  afterEach(() => {
    stopPrometheusMetrics();
  });

  it("should handle /metrics endpoint", () => {
    const req = {
      url: "/metrics",
      method: "GET",
      headers: {},
    } as IncomingMessage;

    let statusCode = 0;
    let body = "";
    const headers = new Map<string, string>();

    const res = {
      statusCode: 0,
      setHeader: (name: string, value: string) => headers.set(name, value),
      end: (data: string) => {
        body = data;
      },
    } as unknown as ServerResponse;

    Object.defineProperty(res, "statusCode", {
      get: () => statusCode,
      set: (v: number) => {
        statusCode = v;
      },
    });

    const handled = handleMetricsHttpRequest(req, res);

    expect(handled).toBe(true);
    expect(statusCode).toBe(200);
    expect(headers.get("Content-Type")).toContain("text/plain");
    expect(body).toContain("moltbot_uptime_seconds");
  });

  it("should not handle non-metrics endpoints", () => {
    const req = {
      url: "/other",
      method: "GET",
      headers: {},
    } as IncomingMessage;

    const res = {} as ServerResponse;
    const handled = handleMetricsHttpRequestWithOptions(req, res, { enabled: true });

    expect(handled).toBe(false);
  });

  it("should reject non-GET requests to /metrics", () => {
    const req = {
      url: "/metrics",
      method: "POST",
      headers: {},
    } as IncomingMessage;

    let statusCode = 0;
    const headers = new Map<string, string>();

    const res = {
      statusCode: 0,
      setHeader: (name: string, value: string) => headers.set(name, value),
      end: () => {},
    } as unknown as ServerResponse;

    Object.defineProperty(res, "statusCode", {
      get: () => statusCode,
      set: (v: number) => {
        statusCode = v;
      },
    });

    const handled = handleMetricsHttpRequestWithOptions(req, res, { enabled: true });

    expect(handled).toBe(true);
    expect(statusCode).toBe(405);
  });

  it("should accumulate token usage metrics", () => {
    emitDiagnosticEvent({
      type: "model.usage",
      provider: "anthropic",
      model: "claude-3-opus",
      channel: "telegram",
      usage: {
        input: 100,
        output: 50,
        cacheRead: 25,
      },
      costUsd: 0.01,
      durationMs: 1500,
    });

    const req = {
      url: "/metrics",
      method: "GET",
      headers: {},
    } as IncomingMessage;

    let body = "";
    const res = {
      statusCode: 200,
      setHeader: () => {},
      end: (data: string) => {
        body = data;
      },
    } as unknown as ServerResponse;

    handleMetricsHttpRequestWithOptions(req, res, { enabled: true });

    expect(body).toContain("moltbot_tokens_total");
    expect(body).toContain('type="input"');
    expect(body).toContain('type="output"');
    expect(body).toContain('provider="anthropic"');
    expect(body).toContain("moltbot_cost_usd_total");
    expect(body).toContain("moltbot_llm_duration_ms");
  });

  it("should accumulate webhook metrics", () => {
    emitDiagnosticEvent({
      type: "webhook.received",
      channel: "telegram",
      updateType: "message",
    });

    emitDiagnosticEvent({
      type: "webhook.processed",
      channel: "telegram",
      updateType: "message",
      durationMs: 50,
    });

    const req = {
      url: "/metrics",
      method: "GET",
      headers: {},
    } as IncomingMessage;

    let body = "";
    const res = {
      statusCode: 200,
      setHeader: () => {},
      end: (data: string) => {
        body = data;
      },
    } as unknown as ServerResponse;

    handleMetricsHttpRequestWithOptions(req, res, { enabled: true });

    expect(body).toContain("moltbot_webhook_received_total");
    expect(body).toContain("moltbot_webhook_processed_total");
    expect(body).toContain("moltbot_webhook_duration_ms");
  });

  it("should accumulate message processing metrics", () => {
    emitDiagnosticEvent({
      type: "message.queued",
      channel: "telegram",
      source: "webhook",
      queueDepth: 2,
    });

    emitDiagnosticEvent({
      type: "message.processed",
      channel: "telegram",
      outcome: "completed",
      durationMs: 2500,
    });

    const req = {
      url: "/metrics",
      method: "GET",
      headers: {},
    } as IncomingMessage;

    let body = "";
    const res = {
      statusCode: 200,
      setHeader: () => {},
      end: (data: string) => {
        body = data;
      },
    } as unknown as ServerResponse;

    handleMetricsHttpRequestWithOptions(req, res, { enabled: true });

    expect(body).toContain("moltbot_messages_queued_total");
    expect(body).toContain("moltbot_messages_processed_total");
    expect(body).toContain("moltbot_message_duration_ms");
    expect(body).toContain("moltbot_queue_depth");
  });

  it("should reject disabled metrics access", () => {
    const req = {
      url: "/metrics",
      method: "GET",
      headers: {},
    } as IncomingMessage;

    let statusCode = 0;
    let body = "";
    const res = {
      statusCode: 0,
      setHeader: () => {},
      end: (data: string) => {
        body = data;
      },
    } as unknown as ServerResponse;

    Object.defineProperty(res, "statusCode", {
      get: () => statusCode,
      set: (v: number) => {
        statusCode = v;
      },
    });

    const handled = handleMetricsHttpRequestWithOptions(req, res, { enabled: false });

    expect(handled).toBe(true);
    expect(statusCode).toBe(403);
    expect(body).toBe("Forbidden");
  });
});
