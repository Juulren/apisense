import {
  columns,
  migrationV1,
  migrationV2,
  migrationV3,
  migrationV4,
  migrationV5,
} from "./schema";
import {
  TABLES,
  type AnyRow,
  type BaseRow,
  type EntityMap,
  type Input,
  type QueueItem,
  type SqlPort,
  type SqlValue,
  type Table,
} from "./types";
import { quietClassSql } from "../../supabase/functions/_shared/edgePayload";
const metadata = [
  "id",
  "updated_at",
  "synced_at",
  "deleted_at",
  "local_revision",
];
type Dictionary = Record<string, SqlValue>;
export class Repository {
  private tail: Promise<unknown> = Promise.resolve();
  private listeners = new Set<() => void>();
  constructor(
    readonly sql: SqlPort,
    private uuid: () => string,
    private now: () => Date = () => new Date(),
  ) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private emit() {
    this.listeners.forEach((listener) => listener());
  }
  private exclusive<T>(action: () => Promise<T>): Promise<T> {
    const result = this.tail.then(action);
    this.tail = result.catch(() => {});
    return result;
  }
  private async transaction<T>(
    action: () => Promise<T>,
    /** Whether the screens have anything new to read afterwards. */
    changed: (result: T) => boolean = () => true,
  ): Promise<T> {
    return this.exclusive(async () => {
      await this.sql.exec("BEGIN IMMEDIATE");
      try {
        const result = await action();
        await this.sql.exec("COMMIT");
        if (changed(result)) this.emit();
        return result;
      } catch (error) {
        await this.sql.exec("ROLLBACK");
        throw error;
      }
    });
  }
  async initialize() {
    await this.sql.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
    const version =
      (await this.sql.all<{ user_version: number }>("PRAGMA user_version"))[0]
        ?.user_version ?? 0;
    if (version > 5)
      throw new Error(
        "La base local requiere una versión más reciente de Apisense",
      );
    if (version < 1) await this.transaction(() => this.sql.exec(migrationV1));
    if (version < 2) await this.transaction(() => this.sql.exec(migrationV2));
    if (version < 3) await this.transaction(() => this.sql.exec(migrationV3));
    if (version < 4) await this.transaction(() => this.sql.exec(migrationV4));
    if (version < 5) await this.transaction(() => this.sql.exec(migrationV5));
  }
  private async insert(table: Table, row: Dictionary) {
    const allowed = new Set<string>([...metadata, ...columns[table]]);
    const keys = Object.keys(row).filter((key) => allowed.has(key));
    await this.sql.run(
      `INSERT INTO ${table} (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")}) ON CONFLICT(id) DO UPDATE SET ${keys
        .filter((key) => key !== "id")
        .map((key) => `${key}=excluded.${key}`)
        .join(",")}`,
      keys.map((key) => row[key] ?? null),
    );
  }
  async save<K extends Table>(
    table: K,
    input: Input<K>,
  ): Promise<EntityMap[K]> {
    return this.transaction(async () => {
      const id = input.id ?? this.uuid();
      const old = (
        await this.sql.all<BaseRow>(`SELECT * FROM ${table} WHERE id=?`, [id])
      )[0];
      // A stale object (for example read before removeHive committed) must not
      // bring a removed record back: only keeping it removed is allowed.
      if (old?.deleted_at && !input.deleted_at)
        throw new Error("El registro ya no está disponible");
      const updated_at = new Date(
        Math.max(
          this.now().getTime(),
          old ? Date.parse(old.updated_at) + 1 : 0,
        ),
      ).toISOString();
      const row = {
        ...input,
        id,
        updated_at,
        synced_at: null,
        deleted_at: input.deleted_at ?? null,
        local_revision: (old?.local_revision ?? 0) + 1,
      } as EntityMap[K];
      await this.insert(table, row as unknown as Dictionary);
      await this.enqueue(table, id, row.local_revision);
      return row;
    });
  }
  /**
   * Saves one review on many node verdicts atomically (an alert episode). Skips
   * removed verdicts, those of a removed hive and those already reviewed (for
   * example on another phone); resolves to how many it saved.
   * Does not call save(): a nested transaction would wait on itself.
   */
  async reviewVerdicts(
    ids: string[],
    review: Pick<
      EntityMap["edge_verdicts"],
      "review" | "reviewed_at" | "review_note"
    >,
  ): Promise<number> {
    return this.transaction(async () => {
      let saved = 0;
      for (const id of ids) {
        const old = (
          await this.sql.all<EntityMap["edge_verdicts"]>(
            `SELECT v.* FROM edge_verdicts v JOIN hives h ON h.id = v.hive_id
              WHERE v.id=? AND v.review IS NULL AND v.deleted_at IS NULL
                AND h.deleted_at IS NULL`,
            [id],
          )
        )[0];
        if (!old) continue;
        const row = {
          ...old,
          ...review,
          updated_at: new Date(
            Math.max(this.now().getTime(), Date.parse(old.updated_at) + 1),
          ).toISOString(),
          synced_at: null,
          local_revision: old.local_revision + 1,
        };
        await this.insert("edge_verdicts", row as unknown as Dictionary);
        await this.enqueue("edge_verdicts", id, row.local_revision);
        saved++;
      }
      return saved;
    });
  }
  private enqueue(table: Table, id: string, revision: number) {
    return this.sql.run(
      "INSERT INTO sync_queue(table_name,record_id,revision,next_retry_at) VALUES (?,?,?,?) ON CONFLICT(table_name,record_id) DO UPDATE SET revision=excluded.revision,attempts=0,next_retry_at=excluded.next_retry_at,last_error=NULL",
      [table, id, revision, this.now().toISOString()],
    );
  }
  private async tombstone(table: Table, row: AnyRow) {
    const stamp = new Date(
      Math.max(this.now().getTime(), Date.parse(row.updated_at) + 1),
    ).toISOString();
    const next = {
      ...row,
      // A removed node must free its DevEUI so it can be linked to another hive.
      ...(table === "iot_microphones" ? { dev_eui: null } : {}),
      updated_at: stamp,
      deleted_at: stamp,
      synced_at: null,
      local_revision: row.local_revision + 1,
    };
    await this.insert(table, next as unknown as Dictionary);
    await this.enqueue(table, row.id, next.local_revision);
  }
  /**
   * Node verdicts the app needs, newest first. The table grows with every uplink,
   * so it is never loaded whole: unreviewed alerts (however old), the latest
   * verdict of every hive, and alerts recorded or reviewed since a date. When
   * they do not all fit in the limit, each hive's latest comes first, then the
   * pending alerts, and only then the rest: reviewed ones never push those out.
   */
  async recentVerdicts(since: string, limit = 500) {
    const alerts = `NOT ${quietClassSql()}`;
    const latest = `id IN (SELECT id FROM (
                 SELECT id, ROW_NUMBER() OVER (PARTITION BY hive_id ORDER BY recorded_at DESC, id DESC) AS rn
                 FROM edge_verdicts WHERE deleted_at IS NULL) WHERE rn = 1)`;
    return this.exclusive(() =>
      this.sql.all<EntityMap["edge_verdicts"]>(
        `SELECT * FROM edge_verdicts WHERE id IN (
            SELECT id FROM edge_verdicts WHERE deleted_at IS NULL AND (
              (${alerts} AND review IS NULL)
              OR (${alerts} AND (recorded_at >= ? OR reviewed_at >= ?))
              OR ${latest}
            ) ORDER BY CASE WHEN ${latest} THEN 0 WHEN ${alerts} AND review IS NULL THEN 1 ELSE 2 END,
                       recorded_at DESC, id DESC
            LIMIT ?
          ) ORDER BY recorded_at DESC, id DESC`,
        [since, since, limit],
      ),
    );
  }
  /**
   * Node messages per hive and local day (the timeline), counted in SQL so the
   * thousands of "usual sound" rows never have to be loaded. `tzMinutes` is the
   * offset from UTC used to cut the days.
   */
  async verdictDayStats(since: string, tzMinutes: number) {
    const modifier = `${tzMinutes < 0 ? "-" : "+"}${Math.abs(Math.trunc(tzMinutes))} minutes`;
    return this.exclusive(() =>
      this.sql.all<{ hive_id: string; day: string; total: number; different: number; learning: number; last: string }>(
        // total and different count only messages where the node judged; flag 8 = still learning.
        `SELECT hive_id, date(recorded_at, ?) AS day, MAX(recorded_at) AS last,
                SUM(CASE WHEN (flags & 8) = 0 THEN 1 ELSE 0 END) AS total,
                SUM(CASE WHEN (flags & 8) = 0 AND NOT ${quietClassSql()} THEN 1 ELSE 0 END) AS different,
                SUM(CASE WHEN (flags & 8) <> 0 THEN 1 ELSE 0 END) AS learning
           FROM edge_verdicts
          WHERE deleted_at IS NULL AND source = 'lora' AND recorded_at >= ?
          GROUP BY hive_id, day`,
        [modifier, since],
      ),
    );
  }
  /**
   * Local housekeeping: ordinary "usual sound" verdicts that are already synced and
   * older than the cut-off are dropped (the server keeps them 30 days). Alerts,
   * reviewed verdicts and anything not yet synced are never touched.
   */
  async pruneVerdicts(before: string) {
    return this.exclusive(async () => {
      const result = await this.sql.run(
        "DELETE FROM edge_verdicts WHERE class_code = 0 AND review IS NULL AND synced_at IS NOT NULL AND recorded_at < ?",
        [before],
      );
      return result.changes;
    });
  }
  /**
   * Removes a hive and the records that only make sense with it (microphones,
   * inspections, brood cycles) as tombstones, atomically, so every change syncs.
   * Readings and summaries are intentionally left alone: they are hidden by the
   * hive's absence, which avoids uploading clips of a hive nobody can see.
   * Does not call save(): a nested transaction would wait on itself.
   */
  async removeHive(hiveId: string): Promise<void> {
    await this.transaction(async () => {
      const hive = (
        await this.sql.all<EntityMap["hives"]>(
          "SELECT * FROM hives WHERE id=?",
          [hiveId],
        )
      )[0];
      if (!hive || hive.deleted_at)
        throw new Error("La colmena ya no está disponible");
      for (const table of [
        "iot_microphones",
        "inspections",
        "brood_cycles",
      ] as const) {
        const rows = await this.sql.all<AnyRow>(
          `SELECT * FROM ${table} WHERE hive_id=? AND deleted_at IS NULL`,
          [hiveId],
        );
        for (const row of rows) await this.tombstone(table, row);
      }
      await this.tombstone("hives", hive);
    });
  }
  async list<K extends Table>(
    table: K,
    includeDeleted = false,
  ): Promise<EntityMap[K][]> {
    return this.exclusive(() =>
      this.sql.all<EntityMap[K]>(
        `SELECT * FROM ${table}${includeDeleted ? "" : " WHERE deleted_at IS NULL"} ORDER BY id`,
      ),
    );
  }
  async get<K extends Table>(
    table: K,
    id: string,
  ): Promise<EntityMap[K] | undefined> {
    return this.exclusive(
      async () =>
        (
          await this.sql.all<EntityMap[K]>(
            `SELECT * FROM ${table} WHERE id=?`,
            [id],
          )
        )[0],
    );
  }
  async setting(key: string): Promise<string | undefined> {
    return this.exclusive(
      async () =>
        (
          await this.sql.all<{ value: string }>(
            "SELECT value FROM app_settings WHERE key=?",
            [key],
          )
        )[0]?.value,
    );
  }
  async setSetting(key: string, value: string) {
    await this.transaction(() =>
      this.sql.run(
        "INSERT INTO app_settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        [key, value],
      ),
    );
  }
  async checkpoint(): Promise<string | null> {
    return this.exclusive(
      async () =>
        (
          await this.sql.all<{ value: string }>(
            "SELECT value FROM sync_meta WHERE key='lastPulledAt'",
          )
        )[0]?.value ?? null,
    );
  }
  async setCheckpoint(value: string) {
    await this.transaction(
      () =>
        this.sql.run(
          "INSERT INTO sync_meta VALUES ('lastPulledAt',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
          [value],
        ),
      () => false,
    );
  }
  async pending(now: string): Promise<QueueItem[]> {
    return this.exclusive(async () => {
      const queue = await this.sql.all<Omit<QueueItem, "row">>(
        "SELECT * FROM sync_queue WHERE next_retry_at <= ?",
        [now],
      );
      const rows: QueueItem[] = [];
      for (const item of queue) {
        const row = (
          await this.sql.all<AnyRow>(
            `SELECT * FROM ${item.table_name} WHERE id=?`,
            [item.record_id],
          )
        )[0];
        if (row) rows.push({ ...item, row });
      }
      return rows.sort(
        (a, b) => TABLES.indexOf(a.table_name) - TABLES.indexOf(b.table_name),
      );
    });
  }
  async pendingCount() {
    return this.exclusive(
      async () =>
        (
          await this.sql.all<{ count: number }>(
            "SELECT COUNT(*) AS count FROM sync_queue",
          )
        )[0]?.count ?? 0,
    );
  }
  async acknowledge(item: QueueItem, storagePath?: string) {
    await this.transaction(async () => {
      const extra =
        storagePath && item.table_name === "audio_samples"
          ? ",audio_file_url=?"
          : "";
      const args: SqlValue[] = [item.row.updated_at];
      if (extra) args.push(storagePath!);
      args.push(item.record_id, item.revision);
      await this.sql.run(
        `UPDATE ${item.table_name} SET synced_at=?${extra} WHERE id=? AND local_revision=?`,
        args,
      );
      await this.sql.run(
        "DELETE FROM sync_queue WHERE table_name=? AND record_id=? AND revision=?",
        [item.table_name, item.record_id, item.revision],
      );
    });
  }
  async failed(item: QueueItem, error: unknown, now: Date) {
    const delay = Math.min(300_000, 1000 * 2 ** Math.min(item.attempts, 8));
    await this.transaction(() =>
      this.sql.run(
        "UPDATE sync_queue SET attempts=attempts+1,next_retry_at=?,last_error=? WHERE table_name=? AND record_id=? AND revision=?",
        [
          new Date(now.getTime() + delay).toISOString(),
          String(error).slice(0, 300),
          item.table_name,
          item.record_id,
          item.revision,
        ],
      ),
    );
  }
  async applyRemote<K extends Table>(table: K, rows: EntityMap[K][]) {
    await this.transaction(async () => {
      let written = 0;
      for (const remote of rows) {
        const local = (
          await this.sql.all<EntityMap[K]>(
            `SELECT * FROM ${table} WHERE id=?`,
            [remote.id],
          )
        )[0];
        if (
          local &&
          (local.synced_at === null ||
            local.updated_at > local.synced_at ||
            // For microphones with nothing waiting to be sent, the server wins
            // whatever the clocks say: it may keep its own DevEUI over an upload,
            // and a phone running ahead would never accept the correction.
            (table !== "iot_microphones" &&
              local.updated_at > remote.updated_at))
        )
          continue;
        const row = {
          ...remote,
          synced_at: remote.updated_at,
          local_revision: local?.local_revision ?? 0,
        } as unknown as Dictionary;
        if (table === "audio_samples")
          row.local_audio_uri =
            (local as EntityMap["audio_samples"] | undefined)
              ?.local_audio_uri ?? null;
        // Each sync asks again for the last two minutes: a row that is already
        // here, to the letter, is nothing new.
        const known = local as unknown as Dictionary | undefined;
        if (
          known &&
          [...metadata, ...columns[table]].every(
            (key) => !(key in row) || known[key] === row[key],
          )
        )
          continue;
        written++;
        // The server allows a DevEUI on one microphone only, so its row wins:
        // otherwise a node moved elsewhere would make every download fail.
        if (table === "iot_microphones" && row.dev_eui)
          await this.sql.run(
            "UPDATE iot_microphones SET dev_eui=NULL WHERE dev_eui=? AND id<>?",
            [row.dev_eui as SqlValue, remote.id],
          );
        await this.insert(table, row);
      }
      return written;
    }, (written) => written > 0);
  }
  async recoverQueue() {
    await this.transaction(async () => {
      let queued = 0;
      for (const table of TABLES)
        queued += (await this.sql.run(
          `INSERT INTO sync_queue(table_name,record_id,revision,next_retry_at) SELECT ?,id,local_revision,updated_at FROM ${table} WHERE synced_at IS NULL OR updated_at > synced_at ON CONFLICT(table_name,record_id) DO NOTHING`,
          [table],
        )).changes;
      return queued;
    }, (queued) => queued > 0);
  }
  async close() {
    await this.exclusive(() => this.sql.close());
    this.listeners.clear();
  }
}
