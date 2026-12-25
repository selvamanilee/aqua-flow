import type { TokenStore } from '@aquaflow/api-client';
import { createSqliteStore, KeyValueStore } from '@aquaflow/cache';
import { getRandomBytesAsync } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';

/** The phone's keychain or keystore. The entries never leave this device, also not in a backup. */
const OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
const TOKEN = 'aquaflow.refresh'; const DATABASE_KEY = 'aquaflow.database'; const FILE = 'aquaflow.db';

export const tokenStore: TokenStore | undefined = {
  getRefreshToken: () => SecureStore.getItemAsync(TOKEN, OPTIONS),
  setRefreshToken: (token) => (token ? SecureStore.setItemAsync(TOKEN, token, OPTIONS) : SecureStore.deleteItemAsync(TOKEN, OPTIONS)),
};

async function databaseKey(): Promise<string> {
  const known = await SecureStore.getItemAsync(DATABASE_KEY, OPTIONS); if (known) return known;
  const key = Array.from(await getRandomBytesAsync(32), (b) => b.toString(16).padStart(2, '0')).join('');
  await SecureStore.setItemAsync(DATABASE_KEY, key, OPTIONS); return key;
}
async function unlock(): Promise<SQLite.SQLiteDatabase> {
  const db = await SQLite.openDatabaseAsync(FILE);
  try {
    await db.execAsync(`PRAGMA key = "x'${await databaseKey()}'"`);
    await db.getFirstAsync('SELECT count(*) FROM sqlite_master'); // fails when the file was made with another key
    return db;
  } catch (e) { await db.closeAsync().catch(() => undefined); throw e; }
}
/** Customer names, addresses and phone numbers are kept only in a database encrypted with SQLCipher. */
async function open(): Promise<SQLite.SQLiteDatabase> {
  let db: SQLite.SQLiteDatabase;
  try { db = await unlock(); } catch { await SQLite.deleteDatabaseAsync(FILE).catch(() => undefined); db = await unlock(); } // the key is gone, so nobody can read the old file
  const cipher = await db.getFirstAsync<{ cipher_version?: string }>('PRAGMA cipher_version');
  if (!cipher?.cipher_version && !__DEV__) { await db.closeAsync(); return SQLite.openDatabaseAsync(':memory:'); } // built without SQLCipher: keep nothing on the disk
  await db.execAsync('PRAGMA journal_mode = WAL');
  return db;
}
export const createVault = (): KeyValueStore => createSqliteStore(open);
