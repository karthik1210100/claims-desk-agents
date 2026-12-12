import { appendFileSync, mkdirSync } from "node:fs";
import { trace } from "@opentelemetry/api";
import { JsonTraceSerializer } from "@opentelemetry/otlp-transformer";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BasicTracerProvider, type ReadableSpan, SimpleSpanProcessor, type SpanExporter } from "@opentelemetry/sdk-trace-base";

/** Writes every span to `<dir>/<run id>.jsonl` as it ends, in the OpenTelemetry file format, so a crash loses nothing finished. */
export function recordTraces(dir: string) {
  mkdirSync(dir, { recursive: true });
  const exporter: SpanExporter = {
    export(spans, done) {
      for (const span of spans) appendFileSync(`${dir}/${span.attributes["claims.run_id"]}.jsonl`, `${serialize(span)}\n`);
      done({ code: 0 });
    },
    shutdown: async () => {},
  };
  const provider = new BasicTracerProvider({
    resource: resourceFromAttributes({ "service.name": "claims-desk" }), spanProcessors: [new SimpleSpanProcessor(exporter)],
  });
  trace.setGlobalTracerProvider(provider);
  return () => provider.shutdown();
}

const serialize = (span: ReadableSpan) => new TextDecoder().decode(JsonTraceSerializer.serializeRequest([span]));

interface OtlpSpan { name: string; startTimeUnixNano: string; attributes?: { key: string; value: { stringValue?: string } }[] }

/** The nodes a run visited, read back from its trace file alone. */
export function pathInTrace(file: string): string[] {
  const spans = file.trim().split("\n").flatMap((line) =>
    (JSON.parse(line).resourceSpans as { scopeSpans: { spans: OtlpSpan[] }[] }[]).flatMap((r) => r.scopeSpans.flatMap((s) => s.spans)));
  return spans.filter((s) => !s.name.startsWith("claim ")).sort((a, b) => a.startTimeUnixNano < b.startTimeUnixNano ? -1 : 1)
    .flatMap((s) => [s.name, ...(s.attributes ?? []).filter((a) => a.key === "claims.ending").map((a) => a.value.stringValue!)]);
}
