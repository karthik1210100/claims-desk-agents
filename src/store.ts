import { SQL } from "bun";
import type { Event } from "./log.ts";

/** One line in the insurer's claims system. This is the only thing in the project that stands for real money. */
export interface Written { claimId: string; runId: string; action: "pay" | "decline"; payoutCents: number; hash: string; by: string }

export interface Store {
  /** The log of a run, and how long ago its last event was written. */
  load(runId: string): Promise<{ events: Event[]; idleMs: number }>;
  /**
   * Adds events at position `seq`, and the claims-system line with them, or does nothing at all. `taken` means another
   * worker has already written that position. `already_settled` means the claim has its line in the claims system.
   */
  append(runId: string, seq: number, events: Event[], write?: Written): Promise<"ok" | "taken" | "already_settled">;
  written(): Promise<Written[]>;
}

/** Both stores write a claims-system line only beside the approval of that very draft, in the same write. */
function mustBeApproved(events: Event[], write?: Written) {
  if (write && !events.some((e) => e.type === "decided" && e.approve && e.hash === write.hash))
    throw new Error("A claims-system line needs the approval of that exact draft beside it");
}

/** A position that is not the next one: someone else wrote it, or the log would get a gap. */
class Taken extends Error {}

export class MemoryStore implements Store {
  private logs = new Map<string, { events: string[]; at: number }>();
  private lines = new Map<string, Written>();

  constructor(private now = Date.now) {}
  async load(runId: string) {
    const log = this.logs.get(runId);
    return { events: (log?.events ?? []).map((e) => JSON.parse(e) as Event), idleMs: log ? this.now() - log.at : Infinity };
  }
  async append(runId: string, seq: number, events: Event[], write?: Written) {
    mustBeApproved(events, write);
    const log = this.logs.get(runId) ?? { events: [], at: 0 };
    if (log.events.length !== seq) return "taken";
    if (write && this.lines.has(write.claimId)) return "already_settled";
    if (write) this.lines.set(write.claimId, write);
    this.logs.set(runId, { events: [...log.events, ...events.map((e) => JSON.stringify(e))], at: this.now() });
    return "ok";
  }
  async written() { return [...this.lines.values()]; }
}

/** The unique key on (run_id, seq) is the only lock: two workers can both think about a step, one of them gets to write it. */
export class PostgresStore implements Store {
  private sql: SQL;
  constructor(url: string) { this.sql = new SQL(url, { max: 8, onnotice: () => {} } as SQL.Options); }

  async migrate() {
    // json, not jsonb: the text must come back exactly as it was written, or the approval hash would change.
    await this.sql.unsafe(`
      create table if not exists events (
        run_id text not null, seq int not null, body json not null, at timestamptz not null default clock_timestamp(),
        primary key (run_id, seq));
      create table if not exists claims_system (
        claim_id text primary key, run_id text not null, decided_seq int not null, action text not null check (action in ('pay', 'decline')),
        payout_cents int not null check ((action = 'pay') = (payout_cents > 0)), hash text not null, approved_by text not null,
        foreign key (run_id, decided_seq) references events (run_id, seq));`).simple();
  }
  async load(runId: string) {
    const rows = await this.sql`select body, extract(epoch from clock_timestamp() - at) * 1000 as idle from events where run_id = ${runId} order by seq`;
    return { events: rows.map((r: { body: Event }) => r.body), idleMs: rows.length ? Number(rows.at(-1).idle) : Infinity };
  }
  async append(runId: string, seq: number, events: Event[], write?: Written) {
    mustBeApproved(events, write);
    try {
      await this.sql.begin(async (tx) => {
        const [{ count }] = await tx`select count(*)::int as count from events where run_id = ${runId}`;
        if (count !== seq) throw new Taken();
        for (const [i, event] of events.entries()) await tx`insert into events (run_id, seq, body) values (${runId}, ${seq + i}, ${JSON.stringify(event)}::text::json)`;
        if (write) await tx`insert into claims_system (claim_id, run_id, decided_seq, action, payout_cents, hash, approved_by)
          values (${write.claimId}, ${runId}, ${seq}, ${write.action}, ${write.payoutCents}, ${write.hash}, ${write.by})`;
      });
      return "ok";
    } catch (error) {
      if (error instanceof Taken) return "taken";
      const { errno, constraint } = error as { errno?: string; constraint?: string };
      if (errno !== "23505") throw error;
      return constraint === "claims_system_pkey" ? "already_settled" : "taken";
    }
  }
  async written(): Promise<Written[]> {
    const rows = await this.sql`select * from claims_system order by claim_id`;
    return rows.map((r: Record<string, unknown>) => ({
      claimId: r.claim_id, runId: r.run_id, action: r.action, payoutCents: r.payout_cents, hash: r.hash, by: r.approved_by,
    }) as Written);
  }
  close() { return this.sql.end(); }
}
