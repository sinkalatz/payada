import { getApps, initializeApp } from "firebase/app";
import { browserLocalPersistence, getAuth, setPersistence } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

export let auth = null;
export let db = null;
let currentFirebaseConfig = null;

const firebaseChangeListeners = new Set();

export function isFirebaseReady() {
  return Boolean(auth && db);
}

export function getCurrentFirebaseConfig() {
  return currentFirebaseConfig ? { ...currentFirebaseConfig } : null;
}

export function parseFirebaseConfigSnippet(rawText) {
  const source = String(rawText || "").trim();
  if (!source) return null;

  const keys = [
    "apiKey",
    "authDomain",
    "projectId",
    "storageBucket",
    "messagingSenderId",
    "appId",
    "measurementId",
  ];
  const parsed = {};
  let matchedCount = 0;

  try {
    const jsonCandidate = JSON.parse(source);
    if (jsonCandidate && typeof jsonCandidate === "object") {
      for (const key of keys) {
        if (typeof jsonCandidate[key] === "string" && jsonCandidate[key].trim()) {
          parsed[key] = jsonCandidate[key].trim();
          matchedCount += 1;
        }
      }
      if (matchedCount > 0) return parsed;
    }
  } catch {
    // Fall back to safe regex extraction for JS object literal snippets
  }

  for (const key of keys) {
    const regex = new RegExp(`(?:["']?${key}["']?)\\s*:\\s*["'\`]([^"'\`]+)["'\`]`, "i");
    const m = source.match(regex);
    if (m && m[1] && m[1].trim()) {
      parsed[key] = m[1].trim();
      matchedCount += 1;
    }
  }

  return matchedCount > 0 ? parsed : null;
}

export function onFirebaseConfigChanged(listener) {
  firebaseChangeListeners.add(listener);
  return () => {
    firebaseChangeListeners.delete(listener);
  };
}

export function applyCustomFirebaseConfig(config) {
  if (!config || !config.apiKey || !config.projectId || !config.authDomain) {
    if (!auth && !db && !currentFirebaseConfig) {
      return { auth: null, db: null };
    }
    auth = null;
    db = null;
    currentFirebaseConfig = null;
  } else {
    const cleanConfig = {
      apiKey: String(config.apiKey).trim(),
      authDomain: String(config.authDomain).trim(),
      projectId: String(config.projectId).trim(),
      storageBucket: String(config.storageBucket || "").trim(),
      messagingSenderId: String(config.messagingSenderId || "").trim(),
      appId: String(config.appId || "").trim(),
    };
    const isSameConfig =
      auth &&
      db &&
      currentFirebaseConfig &&
      currentFirebaseConfig.apiKey === cleanConfig.apiKey &&
      currentFirebaseConfig.authDomain === cleanConfig.authDomain &&
      currentFirebaseConfig.projectId === cleanConfig.projectId &&
      currentFirebaseConfig.storageBucket === cleanConfig.storageBucket &&
      currentFirebaseConfig.messagingSenderId === cleanConfig.messagingSenderId &&
      currentFirebaseConfig.appId === cleanConfig.appId;
    if (isSameConfig) {
      return { auth, db };
    }
    const appName = `cfg_${cleanConfig.projectId}_${cleanConfig.apiKey.slice(-6)}`;
    const existing = getApps().find((a) => a.name === appName);
    const targetApp = existing || initializeApp(cleanConfig, appName);
    auth = getAuth(targetApp);
    db = getFirestore(targetApp);
    currentFirebaseConfig = cleanConfig;
    setPersistence(auth, browserLocalPersistence).catch(() => {});
  }

  for (const listener of firebaseChangeListeners) {
    try {
      listener({ auth, db });
    } catch {
      // Ignore individual listener errors.
    }
  }
  return { auth, db };
}
