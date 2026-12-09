import {
  SUPABASE_ANON_KEY,
  SUPABASE_STORAGE_ENDPOINT,
  SUPABASE_URL,
} from './cloud-config.js';

const SDK_URL = 'https://esm.sh/@supabase/supabase-js@2.49.1';
const TUS_URL = 'https://esm.sh/tus-js-client@4.3.1';
export const MEDIA_BUCKET = 'meridian-media';

let client = null;
let currentUser = null;
let initPromise = null;
let tusModule = null;
let cloudInitError = null;

export function isCloudConfigured() {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

export function getCloudClient() {
  return client;
}

export function getCloudUser() {
  return currentUser;
}

export function getCloudInitError() {
  return cloudInitError;
}

export async function initializeCloud() {
  if (!isCloudConfigured()) return { configured: false, user: null };
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const { createClient } = await import(SDK_URL);
    client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        autoRefreshToken: true,
        detectSessionInUrl: true,
        persistSession: true,
      },
    });
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    currentUser = data.session?.user || null;
    client.auth.onAuthStateChange((event, session) => {
      currentUser = session?.user || null;
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') {
        window.dispatchEvent(new CustomEvent('meridian:auth-change', { detail: { user: currentUser } }));
      }
    });
    cloudInitError = null;
    return { configured: true, user: currentUser };
  })();

  try {
    return await initPromise;
  } catch (error) {
    initPromise = null;
    client = null;
    currentUser = null;
    cloudInitError = error;
    throw error;
  }
}

export async function signIn(email, password) {
  if (!client) throw new Error('Supabase is not configured.');
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  currentUser = data.user;
  return data.user;
}

export async function signUp(email, password) {
  if (!client) throw new Error('Supabase is not configured.');
  const { data, error } = await client.auth.signUp({ email, password });
  if (error) throw error;
  currentUser = data.session?.user || null;
  return { user: data.user, session: data.session };
}

export async function signOut() {
  if (!client) return;
  const { error } = await client.auth.signOut();
  if (error) throw error;
  currentUser = null;
}

export async function loadWorkspace() {
  if (!client || !currentUser) throw new Error('Sign in before loading a workspace.');
  const { data, error } = await client
    .from('user_workspaces')
    .select('state')
    .eq('user_id', currentUser.id)
    .maybeSingle();
  if (error) throw error;
  return data?.state || null;
}

export async function saveWorkspace(state, expectedUserId = '') {
  if (!client || !currentUser) throw new Error('Sign in before saving a workspace.');
  if (expectedUserId && currentUser.id !== expectedUserId) {
    throw new Error('The active account changed before this workspace could be saved.');
  }
  const { error } = await client.from('user_workspaces').upsert({
    user_id: expectedUserId || currentUser.id,
    state,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id' });
  if (error) throw error;
}

export async function listUserMedia() {
  if (!client || !currentUser) throw new Error('Sign in to view your private library.');
  const items = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await client
      .from('media_items')
      .select('id,storage_path,name,folder_path,kind,mime_type,size_bytes,duration_seconds,status,created_at')
      .eq('status', 'uploaded')
      .order('created_at', { ascending: false })
      .range(offset, offset + 999);
    if (error) throw error;
    items.push(...(data || []));
    if (!data || data.length < 1000) return items;
  }
}

export async function createMediaUrl(storagePath, expiresIn = 3600) {
  if (!client || !currentUser) throw new Error('Sign in to open private media.');
  const { data, error } = await client.storage
    .from(MEDIA_BUCKET)
    .createSignedUrl(storagePath, expiresIn);
  if (error) throw error;
  return data.signedUrl;
}

function storageEndpoint() {
  if (SUPABASE_STORAGE_ENDPOINT) return SUPABASE_STORAGE_ENDPOINT.replace(/\/+$/, '');
  const url = new URL(SUPABASE_URL);
  const host = url.hostname.endsWith('.supabase.co')
    ? `${url.hostname.slice(0, -'.supabase.co'.length)}.storage.supabase.co`
    : url.host;
  return `${url.protocol}//${host}/storage/v1/upload/resumable`;
}

async function getTusUpload() {
  if (!tusModule) tusModule = import(TUS_URL);
  const module = await tusModule;
  return module.Upload || module.default?.Upload;
}

export async function uploadUserMedia(file, folderPath, durationSeconds, onProgress = () => {}, mimeTypeOverride = '') {
  if (!client || !currentUser) throw new Error('Sign in before uploading files.');
  const mimeType = mimeTypeOverride || file.type || 'application/octet-stream';
  const { data: reservation, error: reserveError } = await client.rpc('reserve_media_upload', {
    p_name: file.name,
    p_folder_path: folderPath || '',
    p_mime_type: mimeType,
    p_size_bytes: file.size,
    p_duration_seconds: durationSeconds,
  });
  if (reserveError) throw reserveError;

  const reservationData = Array.isArray(reservation) ? reservation[0] : reservation;
  if (!reservationData?.id || !reservationData?.storage_path) {
    throw new Error('The server returned an invalid upload reservation.');
  }

  let upload = null;
  try {
    const { data: sessionData, error: sessionError } = await client.auth.getSession();
    if (sessionError) throw sessionError;
    if (!sessionData.session?.access_token) throw new Error('Your sign-in expired. Sign in again.');
    const TusUpload = await getTusUpload();
    if (typeof TusUpload !== 'function') throw new Error('The resumable upload library did not load.');

    await new Promise((resolve, reject) => {
      upload = new TusUpload(file, {
        endpoint: storageEndpoint(),
        retryDelays: [0, 3000, 5000, 10000, 20000],
        headers: {
          apikey: SUPABASE_ANON_KEY,
          authorization: `Bearer ${sessionData.session.access_token}`,
          'x-upsert': 'false',
        },
        uploadDataDuringCreation: true,
        removeFingerprintOnSuccess: true,
        chunkSize: 6 * 1024 * 1024,
        metadata: {
          bucketName: MEDIA_BUCKET,
          objectName: reservationData.storage_path,
          contentType: mimeType,
          cacheControl: '3600',
          metadata: JSON.stringify({ size_bytes: file.size }),
        },
        onError: reject,
        onProgress: (uploaded, total) => onProgress(total ? uploaded / total : 0),
        onSuccess: resolve,
      });

      upload.start();
    });

    const { error: completeError } = await client.rpc('complete_media_upload', {
      p_media_id: reservationData.id,
    });
    if (completeError) throw completeError;
    return reservationData.id;
  } catch (error) {
    if (upload) {
      try { await upload.abort(true); } catch { /* preserve the original upload error */ }
    }
    const { error: removeError } = await client.storage
      .from(MEDIA_BUCKET)
      .remove([reservationData.storage_path]);
    if (removeError) {
      console.error('Could not remove incomplete upload:', removeError);
    }
    const { error: cancelError } = await client.rpc('cancel_media_upload', {
      p_media_id: reservationData.id,
    });
    if (cancelError) console.error('Could not release upload reservation:', cancelError);
    throw error;
  }
}

export async function deleteUserMedia(item) {
  if (!client || !currentUser) throw new Error('Sign in before deleting files.');
  const { error: removeError } = await client.storage
    .from(MEDIA_BUCKET)
    .remove([item.storage_path]);
  if (removeError) throw removeError;
  const { error: metadataError } = await client.rpc('forget_deleted_media', {
    p_media_id: item.id,
  });
  if (metadataError) throw metadataError;
}
