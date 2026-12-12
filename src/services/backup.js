import { collection, db, getDocs, getNeonStatus, restoreBackupCollections } from "./dbClient";
import firestoreRulesRaw from "./blueprints/firestore.rules?raw";
import firestoreIndexesRaw from "./blueprints/firestore.indexes.json?raw";
import storageRulesRaw from "./blueprints/storage.rules?raw";
import firebaseJsonRaw from "./blueprints/firebase.json?raw";
import packageJsonRaw from "../../package.json?raw";

export const DATABASE_COLLECTIONS = [
  "schools",
  "classes",
  "feeNames",
  "feeTypes",
  "bankAccounts",
  "students",
  "payments",
  "payrollEmployees",
  "payrollSettings",
  "payrollContributions",
  "payrollLoans",
  "payrolls",
  "setupRegistrations",
  "users",
  "accessTokens",
  "pdfLayouts",
  "excelLayouts",
  "systemSettings",
  "activityLogs",
];

export const SYSTEM_COLLECTIONS = [
  "systemSettings",
  "schools",
  "users",
  "setupRegistrations",
  "pdfLayouts",
  "excelLayouts",
  "classes",
  "feeNames",
  "feeTypes",
  "bankAccounts",
  "payrollSettings",
];

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    (Math.floor(date.getSeconds() / 2) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

async function compressDeflateRaw(bytes) {
  if (typeof CompressionStream !== "function" || bytes.length < 64) {
    return { data: bytes, method: 0 };
  }
  try {
    const stream = new CompressionStream("deflate-raw");
    const writer = stream.writable.getWriter();
    const [, buffer] = await Promise.all([
      writer.write(bytes).then(() => writer.close()),
      new Response(stream.readable).arrayBuffer(),
    ]);
    const compressed = new Uint8Array(buffer);
    if (compressed.length > 0 && compressed.length < bytes.length) {
      return { data: compressed, method: 8 };
    }
  } catch {
    // Fallback to uncompressed ZIP store when deflate-raw is unavailable.
  }
  return { data: bytes, method: 0 };
}

export async function buildZipBlob(files) {
  const now = new Date();
  const { dosTime, dosDate } = dosDateTime(now);

  const prepared = await Promise.all(
    files.map(async (file) => {
      const nameBytes = textEncoder.encode(file.name);
      const rawBytes =
        file.content instanceof Uint8Array
          ? file.content
          : textEncoder.encode(String(file.content ?? ""));
      const crc = crc32(rawBytes);
      const { data: compressedBytes, method } = await compressDeflateRaw(rawBytes);
      return {
        nameBytes,
        rawLength: rawBytes.length,
        compressedBytes,
        method,
        crc,
      };
    }),
  );

  let localTotalLength = 0;
  let centralTotalLength = 0;
  for (const item of prepared) {
    localTotalLength += 30 + item.nameBytes.length + item.compressedBytes.length;
    centralTotalLength += 46 + item.nameBytes.length;
  }

  const totalSize = localTotalLength + centralTotalLength + 22;
  const output = new Uint8Array(totalSize);
  const view = new DataView(output.buffer);

  let offset = 0;
  const localOffsets = [];

  for (const item of prepared) {
    localOffsets.push(offset);
    view.setUint32(offset, 0x04034b50, true);
    view.setUint16(offset + 4, 20, true);
    view.setUint16(offset + 6, 0x0800, true);
    view.setUint16(offset + 8, item.method, true);
    view.setUint16(offset + 10, dosTime, true);
    view.setUint16(offset + 12, dosDate, true);
    view.setUint32(offset + 14, item.crc, true);
    view.setUint32(offset + 18, item.compressedBytes.length, true);
    view.setUint32(offset + 22, item.rawLength, true);
    view.setUint16(offset + 26, item.nameBytes.length, true);
    view.setUint16(offset + 28, 0, true);
    output.set(item.nameBytes, offset + 30);
    output.set(item.compressedBytes, offset + 30 + item.nameBytes.length);
    offset += 30 + item.nameBytes.length + item.compressedBytes.length;
  }

  const centralStartOffset = offset;
  prepared.forEach((item, index) => {
    view.setUint32(offset, 0x02014b50, true);
    view.setUint16(offset + 4, 20, true);
    view.setUint16(offset + 6, 20, true);
    view.setUint16(offset + 8, 0x0800, true);
    view.setUint16(offset + 10, item.method, true);
    view.setUint16(offset + 12, dosTime, true);
    view.setUint16(offset + 14, dosDate, true);
    view.setUint32(offset + 16, item.crc, true);
    view.setUint32(offset + 20, item.compressedBytes.length, true);
    view.setUint32(offset + 24, item.rawLength, true);
    view.setUint16(offset + 28, item.nameBytes.length, true);
    view.setUint16(offset + 30, 0, true);
    view.setUint16(offset + 32, 0, true);
    view.setUint16(offset + 34, 0, true);
    view.setUint16(offset + 36, 0, true);
    view.setUint32(offset + 38, 0, true);
    view.setUint32(offset + 42, localOffsets[index], true);
    output.set(item.nameBytes, offset + 46);
    offset += 46 + item.nameBytes.length;
  });

  const centralSize = offset - centralStartOffset;
  view.setUint32(offset, 0x06054b50, true);
  view.setUint16(offset + 4, 0, true);
  view.setUint16(offset + 6, 0, true);
  view.setUint16(offset + 8, prepared.length, true);
  view.setUint16(offset + 10, prepared.length, true);
  view.setUint32(offset + 12, centralSize, true);
  view.setUint32(offset + 16, centralStartOffset, true);
  view.setUint16(offset + 20, 0, true);

  return new Blob([output], { type: "application/zip" });
}

export function serializeFirestoreValue(value, depth = 0) {
  if (depth > 25) return null;
  if (value === null || value === undefined) return value;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (value instanceof Date) {
    return {
      __type: "date",
      iso: Number.isNaN(value.getTime()) ? null : value.toISOString(),
    };
  }
  if (typeof value === "object") {
    if (typeof value.toDate === "function" && typeof value.seconds === "number") {
      let iso = null;
      try {
        iso = value.toDate().toISOString();
      } catch {
        iso = null;
      }
      return {
        __type: "timestamp",
        iso,
        seconds: value.seconds,
        nanoseconds: value.nanoseconds ?? 0,
      };
    }
    if (typeof value.latitude === "number" && typeof value.longitude === "number" && Object.keys(value).length <= 3) {
      return {
        __type: "geopoint",
        latitude: value.latitude,
        longitude: value.longitude,
      };
    }
    if (typeof value.path === "string" && value.firestore) {
      return {
        __type: "ref",
        path: value.path,
      };
    }
    if (typeof value.toBase64 === "function") {
      return {
        __type: "bytes",
        base64: value.toBase64(),
      };
    }
    if (Array.isArray(value)) {
      return value.map((item) => serializeFirestoreValue(item, depth + 1));
    }
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (item !== undefined) {
        out[key] = serializeFirestoreValue(item, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

function serializeDocs(docs) {
  return [...docs]
    .map((item) => serializeFirestoreValue(item))
    .sort((a, b) => String(a?.id || "").localeCompare(String(b?.id || "")));
}

function timestampStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function formatByteSize(bytes) {
  const num = Number(bytes || 0);
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

const BACKUP_REUSE_WINDOW_MS = 10000;
const recentCollectionCache = new Map();

async function fetchCollectionsInParallel(collectionNames, preloaded = {}) {
  const now = Date.now();
  const results = await Promise.all(
    collectionNames.map(async (name) => {
      const liveRows = preloaded[name];
      if (Array.isArray(liveRows) && liveRows.length > 0) {
        const serialized = serializeDocs(liveRows);
        recentCollectionCache.set(name, { rows: serialized, savedAt: now });
        return {
          name,
          rows: serialized,
          source: "memory",
          readsUsed: 0,
          status: "ok",
          error: "",
        };
      }
      const cached = recentCollectionCache.get(name);
      if (cached && now - cached.savedAt < BACKUP_REUSE_WINDOW_MS) {
        return {
          name,
          rows: cached.rows,
          source: "cache",
          readsUsed: 0,
          status: "ok",
          error: "",
        };
      }
      try {
        const snap = await getDocs(collection(db, name));
        const rows = serializeDocs(snap.docs.map((item) => ({ id: item.id, ...item.data() })));
        recentCollectionCache.set(name, { rows, savedAt: Date.now() });
        return {
          name,
          rows,
          source: "firestore",
          readsUsed: snap.size,
          status: "ok",
          error: "",
        };
      } catch (err) {
        return {
          name,
          rows: [],
          source: "firestore",
          readsUsed: 0,
          status: "error",
          error: err?.message || "Failed to read collection.",
        };
      }
    }),
  );
  return results;
}

function firebaseAppSummary() {
  const options = db.app?.options || {};
  return {
    projectId: options.projectId || "",
    authDomain: options.authDomain || "",
    storageBucket: options.storageBucket || "",
    appId: options.appId || "",
  };
}

export async function runDatabaseBackup({ profile, preloaded = {} }) {
  const startedAt = performance.now();
  const createdAt = new Date();
  const results = await fetchCollectionsInParallel(DATABASE_COLLECTIONS, preloaded);

  let totalDocuments = 0;
  let totalReads = 0;
  const collectionStatus = {};
  const files = [];

  for (const entry of results) {
    totalDocuments += entry.rows.length;
    totalReads += entry.readsUsed;
    collectionStatus[entry.name] = {
      count: entry.rows.length,
      source: entry.source,
      status: entry.status,
      ...(entry.error ? { error: entry.error } : {}),
    };
    files.push({
      name: `collections/${entry.name}.json`,
      content: JSON.stringify(entry.rows, null, 2),
    });
  }

  const dbStatus = await getNeonStatus().catch(() => ({ provider: "firebase" }));
  const manifest = {
    backupType: "database",
    formatVersion: "1.1",
    createdAt: createdAt.toISOString(),
    databaseProvider: dbStatus.provider || "firebase",
    firebase: firebaseAppSummary(),
    exportedBy: {
      uid: profile?.uid || "",
      email: profile?.email || "",
      name: profile?.name || "",
      role: profile?.role || "",
    },
    zeroFirebaseWrites: true,
    totalCollections: DATABASE_COLLECTIONS.length,
    totalDocuments,
    firestoreReadsUsed: totalReads,
    collections: collectionStatus,
  };

  const summaryLines = [
    "SCHOOL FEES & PAYROLL - DATABASE BACKUP",
    `Created: ${createdAt.toISOString()}`,
    `Project: ${manifest.firebase.projectId || "-"}`,
    `Exported by: ${profile?.email || "-"}`,
    `Total collections: ${DATABASE_COLLECTIONS.length}`,
    `Total documents: ${totalDocuments}`,
    `Firestore writes used: 0 (Spark/free-tier safe)`,
    `Firestore reads used: ${totalReads}`,
    "",
    "COLLECTIONS SUMMARY:",
    ...results.map(
      (entry) =>
        `- ${entry.name}: ${entry.rows.length} docs (${entry.source}${entry.status === "error" ? `, ERROR: ${entry.error}` : ""})`,
    ),
  ];

  files.unshift(
    { name: "manifest.json", content: JSON.stringify(manifest, null, 2) },
    { name: "README.txt", content: `${summaryLines.join("\n")}\n` },
  );

  const zipBlob = await buildZipBlob(files);
  const filename = `database-backup-${timestampStamp(createdAt)}.zip`;
  triggerBlobDownload(zipBlob, filename);

  const durationMs = Math.round(performance.now() - startedAt);
  const failedCollections = results.filter((entry) => entry.status === "error");

  return {
    filename,
    sizeBytes: zipBlob.size,
    totalDocuments,
    totalCollections: results.length,
    readsUsed: totalReads,
    durationMs,
    failedCollections,
  };
}

export async function runSystemBackup({ profile, preloaded = {}, activeYear, availableYears = [] }) {
  const startedAt = performance.now();
  const createdAt = new Date();
  const results = await fetchCollectionsInParallel(SYSTEM_COLLECTIONS, preloaded);

  let totalDocuments = 0;
  let totalReads = 0;
  const collectionStatus = {};
  const files = [];

  for (const entry of results) {
    totalDocuments += entry.rows.length;
    totalReads += entry.readsUsed;
    collectionStatus[entry.name] = {
      count: entry.rows.length,
      source: entry.source,
      status: entry.status,
      ...(entry.error ? { error: entry.error } : {}),
    };
    files.push({
      name: `system-data/${entry.name}.json`,
      content: JSON.stringify(entry.rows, null, 2),
    });
  }

  let parsedPackage = {};
  try {
    parsedPackage = JSON.parse(packageJsonRaw);
  } catch {
    parsedPackage = {};
  }

  const dbStatus = await getNeonStatus().catch(() => ({ provider: "firebase" }));
  const firebaseSummary = firebaseAppSummary();
  const manifest = {
    backupType: "system",
    formatVersion: "1.1",
    createdAt: createdAt.toISOString(),
    databaseProvider: dbStatus.provider || "firebase",
    app: {
      name: parsedPackage.name || "school-fee-collection-system",
      version: parsedPackage.version || "0.1.0",
      origin: typeof window !== "undefined" ? window.location.origin : "",
      activeYear: Number(activeYear || new Date().getFullYear()),
      availableYears,
    },
    firebase: firebaseSummary,
    exportedBy: {
      uid: profile?.uid || "",
      email: profile?.email || "",
      name: profile?.name || "",
      role: profile?.role || "",
    },
    zeroFirebaseWrites: true,
    totalSystemCollections: SYSTEM_COLLECTIONS.length,
    totalConfigDocuments: totalDocuments,
    firestoreReadsUsed: totalReads,
    collections: collectionStatus,
  };

  const summaryLines = [
    "SCHOOL FEES & PAYROLL - SYSTEM BACKUP",
    `Created: ${createdAt.toISOString()}`,
    `App: ${manifest.app.name} v${manifest.app.version}`,
    `Project: ${firebaseSummary.projectId || "-"}`,
    `Exported by: ${profile?.email || "-"}`,
    `Config documents included: ${totalDocuments}`,
    `Firestore writes used: 0 (Spark/free-tier safe)`,
    `Firestore reads used: ${totalReads}`,
    "",
    "INCLUDED SYSTEM ASSETS:",
    "- config/firestore.rules",
    "- config/firestore.indexes.json",
    "- config/storage.rules",
    "- config/firebase.json",
    "- config/firebase-client-config.json",
    "- config/package.json",
    "",
    "SYSTEM DATA COLLECTIONS:",
    ...results.map(
      (entry) =>
        `- ${entry.name}: ${entry.rows.length} docs (${entry.source}${entry.status === "error" ? `, ERROR: ${entry.error}` : ""})`,
    ),
  ];

  files.unshift(
    { name: "system-manifest.json", content: JSON.stringify(manifest, null, 2) },
    { name: "README.txt", content: `${summaryLines.join("\n")}\n` },
    { name: "config/firestore.rules", content: firestoreRulesRaw },
    { name: "config/firestore.indexes.json", content: firestoreIndexesRaw },
    { name: "config/storage.rules", content: storageRulesRaw },
    { name: "config/firebase.json", content: firebaseJsonRaw },
    { name: "config/package.json", content: packageJsonRaw },
    { name: "config/firebase-client-config.json", content: JSON.stringify(firebaseSummary, null, 2) },
  );

  const zipBlob = await buildZipBlob(files);
  const filename = `system-backup-${timestampStamp(createdAt)}.zip`;
  triggerBlobDownload(zipBlob, filename);

  const durationMs = Math.round(performance.now() - startedAt);
  const failedCollections = results.filter((entry) => entry.status === "error");

  return {
    filename,
    sizeBytes: zipBlob.size,
    totalDocuments,
    totalCollections: results.length,
    readsUsed: totalReads,
    durationMs,
    failedCollections,
  };
}

const RESTORE_ORDER = [
  "systemSettings",
  "schools",
  "users",
  "accessTokens",
  "classes",
  "feeNames",
  "bankAccounts",
  "feeTypes",
  "students",
  "payments",
  "payrollEmployees",
  "payrollSettings",
  "payrollContributions",
  "payrollLoans",
  "payrolls",
  "setupRegistrations",
  "pdfLayouts",
  "excelLayouts",
  "activityLogs",
];

async function decompressDeflateRaw(bytes) {
  if (typeof DecompressionStream !== "function") {
    throw new Error("This browser does not support ZIP deflate decompression. Use Chrome, Edge, Firefox, or Safari 16.4+.");
  }
  const stream = new DecompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  const [, buffer] = await Promise.all([
    writer.write(bytes).then(() => writer.close()),
    new Response(stream.readable).arrayBuffer(),
  ]);
  return new Uint8Array(buffer);
}

async function readZipEntries(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (bytes.length < 22) {
    throw new Error("Selected file is not a valid ZIP archive.");
  }

  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Could not locate ZIP central directory.");
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  let ptr = cdOffset;
  const entries = new Map();

  for (let i = 0; i < totalEntries; i += 1) {
    if (ptr + 46 > bytes.length || view.getUint32(ptr, true) !== 0x02014b50) {
      throw new Error("Corrupted ZIP central directory entry.");
    }
    const method = view.getUint16(ptr + 10, true);
    const expectedCrc = view.getUint32(ptr + 16, true);
    const compSize = view.getUint32(ptr + 20, true);
    const uncompSize = view.getUint32(ptr + 24, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localHeaderOffset = view.getUint32(ptr + 42, true);
    const name = textDecoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith("/")) continue;
    if (localHeaderOffset + 30 > bytes.length || view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      throw new Error(`Corrupted ZIP local header for ${name}.`);
    }
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compressedSlice = bytes.subarray(dataStart, dataStart + compSize);

    let rawBytes;
    if (method === 0) {
      rawBytes = compressedSlice;
    } else if (method === 8) {
      rawBytes = await decompressDeflateRaw(compressedSlice);
    } else {
      throw new Error(`Unsupported ZIP compression method (${method}) for ${name}.`);
    }

    if (uncompSize > 0 && crc32(rawBytes) !== expectedCrc) {
      throw new Error(`Checksum mismatch in backup file: ${name}.`);
    }

    entries.set(name, textDecoder.decode(rawBytes));
  }

  return entries;
}

function resolveCollectionNameFromPath(entryPath) {
  const clean = String(entryPath || "").replace(/\\/g, "/");
  if (!clean.toLowerCase().endsWith(".json")) return null;
  const base = clean.split("/").pop().replace(/\.json$/i, "");
  return DATABASE_COLLECTIONS.includes(base) ? base : null;
}

function unwrapJsonBackupRoot(parsed) {
  let root = parsed;
  if (typeof root === "string") {
    try {
      root = JSON.parse(root);
    } catch {
      return root;
    }
  }
  if (root && typeof root === "object" && !Array.isArray(root) && Array.isArray(root.rows) && root.rows.length > 0) {
    root = root.rows;
  }
  if (Array.isArray(root) && root.length > 0) {
    const first = root[0];
    if (first && typeof first === "object") {
      const candidate =
        first.school_fees_backup_json ??
        first.backup_json ??
        first.result ??
        (Object.keys(first).length === 1 ? Object.values(first)[0] : first);
      if (typeof candidate === "string") {
        try {
          return JSON.parse(candidate);
        } catch {
          return root;
        }
      }
      if (candidate && typeof candidate === "object") {
        return candidate;
      }
    }
  }
  return root;
}

export async function inspectBackupFile(file) {
  if (!file) throw new Error("Select a .zip or .json backup file.");
  const lowerName = String(file.name || "").toLowerCase();
  const collections = {};
  let manifest = null;

  if (lowerName.endsWith(".json")) {
    const rawText = await file.text();
    const parsed = unwrapJsonBackupRoot(JSON.parse(rawText));
    const sourceMap =
      parsed && typeof parsed === "object" && parsed.collections && typeof parsed.collections === "object" && !Array.isArray(parsed.collections)
        ? parsed.collections
        : parsed;
    if (parsed?.manifest && typeof parsed.manifest === "object") {
      manifest = parsed.manifest;
    }
    for (const colName of RESTORE_ORDER) {
      let val = sourceMap?.[colName];
      if (typeof val === "string") {
        try {
          val = JSON.parse(val);
        } catch {
          val = null;
        }
      }
      if (Array.isArray(val)) {
        collections[colName] = val;
      }
    }
  } else {
    const buffer = await file.arrayBuffer();
    const entries = await readZipEntries(buffer);

    const manifestRaw = entries.get("manifest.json") || entries.get("system-manifest.json");
    if (manifestRaw) {
      try {
        manifest = JSON.parse(manifestRaw);
      } catch {
        manifest = null;
      }
    }

    for (const [entryPath, textContent] of entries.entries()) {
      const colName = resolveCollectionNameFromPath(entryPath);
      if (!colName) continue;
      let parsedRows = [];
      try {
        const parsed = JSON.parse(textContent);
        if (Array.isArray(parsed)) parsedRows = parsed;
      } catch {
        throw new Error(`Invalid JSON inside backup entry: ${entryPath}`);
      }
      // Prefer collections/ over system-data/ if both exist in a custom ZIP.
      if (!collections[colName] || entryPath.startsWith("collections/")) {
        collections[colName] = parsedRows;
      }
    }
  }

  const orderedCollections = {};
  const summary = [];
  let totalDocuments = 0;

  for (const colName of RESTORE_ORDER) {
    if (!Array.isArray(collections[colName])) continue;
    orderedCollections[colName] = collections[colName];
    summary.push({ name: colName, count: collections[colName].length });
    totalDocuments += collections[colName].length;
  }

  if (summary.length === 0) {
    throw new Error("No valid School Fees / Payroll collections found in this backup file.");
  }

  return {
    filename: file.name,
    backupType: manifest?.backupType || (summary.length >= DATABASE_COLLECTIONS.length ? "database" : "system"),
    createdAt: manifest?.createdAt || "",
    sourceProvider: manifest?.databaseProvider || "firebase",
    sourceProject: manifest?.firebase?.projectId || "",
    collections: orderedCollections,
    summary,
    totalDocuments,
  };
}

export async function restoreBackupBundle({ collections, mode = "merge", replaceCollections }) {
  const targetReplace = Array.isArray(replaceCollections)
    ? replaceCollections
    : Object.keys(collections || {});
  return restoreBackupCollections({
    collections,
    mode,
    replaceCollections: targetReplace,
  });
}
