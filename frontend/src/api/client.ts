import type {
  AccessTextResponse,
  AddItemResponse,
  CreateRoomRequest,
  CreateRoomResponse,
  GetRoomResponse,
  ItemDTO,
  ItemPolicyInput,
  RoomDTO,
  UpdateRoomSettingsRequest,
} from '../types/clipboard';

export class ApiError extends Error {
  status: number;
  code: string;
  passwordProtected?: boolean;

  constructor(status: number, code: string, message: string, passwordProtected?: boolean) {
    super(message);
    this.status = status;
    this.code = code;
    this.passwordProtected = passwordProtected;
  }
}

export function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[^23456789ABCDEFGHJKLMNPQRSTUVWXYZ]/g, '').slice(0, 8);
}

export function formatCode(code: string): string {
  const clean = normalizeCode(code);
  if (clean.length <= 4) return clean;
  return `${clean.slice(0, 4)}-${clean.slice(4)}`;
}

// Per-room session credentials stored in sessionStorage (cleared when tab closes or room is deleted).
const ownerKey = (code: string) => `clip_owner_${normalizeCode(code)}`;
const itemsKey = (code: string) => `clip_items_${normalizeCode(code)}`;
const pwdKey = (code: string) => `clip_pwd_${normalizeCode(code)}`;
const activeHomeKey = 'clip_active_home_code';

export function getActiveHomeCode(): string {
  return sessionStorage.getItem(activeHomeKey) ?? '';
}

export function setActiveHomeCode(code: string): void {
  const norm = normalizeCode(code);
  if (norm) {
    sessionStorage.setItem(activeHomeKey, norm);
  } else {
    sessionStorage.removeItem(activeHomeKey);
  }
}

export function getOwnerToken(code: string): string {
  return sessionStorage.getItem(ownerKey(code)) ?? '';
}

export function setOwnerToken(code: string, token: string): void {
  sessionStorage.setItem(ownerKey(code), token);
}

export function getRoomPassword(code: string): string {
  return sessionStorage.getItem(pwdKey(code)) ?? '';
}

export function setRoomPassword(code: string, password: string): void {
  if (password) {
    sessionStorage.setItem(pwdKey(code), password);
  } else {
    sessionStorage.removeItem(pwdKey(code));
  }
}

export function getItemTokens(code: string): Record<string, string> {
  try {
    const raw = sessionStorage.getItem(itemsKey(code));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveItemToken(code: string, itemId: string, token: string): void {
  const map = getItemTokens(code);
  map[itemId] = token;
  sessionStorage.setItem(itemsKey(code), JSON.stringify(map));
}

export function removeItemToken(code: string, itemId: string): void {
  const map = getItemTokens(code);
  delete map[itemId];
  sessionStorage.setItem(itemsKey(code), JSON.stringify(map));
}

export function clearRoomSession(code: string): void {
  const norm = normalizeCode(code);
  sessionStorage.removeItem(ownerKey(norm));
  sessionStorage.removeItem(itemsKey(norm));
  sessionStorage.removeItem(pwdKey(norm));
  if (getActiveHomeCode() === norm) {
    sessionStorage.removeItem(activeHomeKey);
  }
}

function buildAuthHeaders(code: string, itemId?: string, itemPassword?: string): Record<string, string> {
  const headers: Record<string, string> = {};
  const owner = getOwnerToken(code);
  if (owner) headers['X-Manage-Token'] = owner;
  const pwd = getRoomPassword(code);
  if (pwd) headers['X-Room-Password'] = pwd;
  if (itemId) {
    const tok = getItemTokens(code)[itemId];
    if (tok) headers['X-Item-Token'] = tok;
  }
  if (itemPassword) {
    headers['X-Item-Password'] = itemPassword;
  }
  return headers;
}

async function parseError(res: Response): Promise<ApiError> {
  try {
    const data = await res.json();
    return new ApiError(
      res.status,
      data.error ?? 'error',
      data.message ?? '请求失败',
      Boolean(data.password_protected),
    );
  } catch {
    return new ApiError(res.status, 'http_error', `请求失败 (${res.status})`);
  }
}

export async function createRoom(req: CreateRoomRequest = {}): Promise<CreateRoomResponse> {
  const res = await fetch('/api/rooms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  if (!res.ok) throw await parseError(res);
  const data = (await res.json()) as CreateRoomResponse;
  setOwnerToken(data.room.code, data.owner_token);
  if (data.item && data.item_token) {
    saveItemToken(data.room.code, data.item.id, data.item_token);
  }
  if (req.password) {
    setRoomPassword(data.room.code, req.password);
  }
  return data;
}

export async function getRoom(code: string): Promise<GetRoomResponse> {
  const norm = normalizeCode(code);
  const res = await fetch(`/api/rooms/${encodeURIComponent(norm)}`, {
    method: 'GET',
    headers: buildAuthHeaders(norm),
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as GetRoomResponse;
}

export async function updateRoomSettings(
  code: string,
  req: UpdateRoomSettingsRequest,
): Promise<RoomDTO> {
  const norm = normalizeCode(code);
  const res = await fetch(`/api/rooms/${encodeURIComponent(norm)}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      ...buildAuthHeaders(norm),
    },
    body: JSON.stringify(req),
  });
  if (!res.ok) throw await parseError(res);
  const data = (await res.json()) as { room: RoomDTO };
  if (req.clear_password) {
    setRoomPassword(norm, '');
  } else if (req.password) {
    setRoomPassword(norm, req.password);
  }
  return data.room;
}

export async function deleteRoom(code: string): Promise<void> {
  const norm = normalizeCode(code);
  const res = await fetch(`/api/rooms/${encodeURIComponent(norm)}`, {
    method: 'DELETE',
    headers: buildAuthHeaders(norm),
  });
  if (!res.ok) throw await parseError(res);
  clearRoomSession(norm);
}

export async function releaseEmptyRoom(code: string, keepalive = false): Promise<boolean> {
  const norm = normalizeCode(code);
  const owner = getOwnerToken(norm);
  if (!norm || !owner) return false;
  try {
    const res = await fetch(`/api/rooms/${encodeURIComponent(norm)}/release`, {
      method: 'POST',
      headers: { 'X-Manage-Token': owner },
      keepalive,
    });
    if (!keepalive) {
      clearRoomSession(norm);
    } else {
      sessionStorage.removeItem(ownerKey(norm));
      sessionStorage.removeItem(itemsKey(norm));
      sessionStorage.removeItem(pwdKey(norm));
      if (getActiveHomeCode() === norm) {
        sessionStorage.removeItem(activeHomeKey);
      }
    }
    if (!res.ok) return false;
    const data = (await res.json()) as { released?: boolean };
    return Boolean(data.released);
  } catch {
    return false;
  }
}

export async function addTextItem(
  code: string,
  content: string,
  policy?: ItemPolicyInput,
): Promise<AddItemResponse> {
  const norm = normalizeCode(code);
  const body: Record<string, unknown> = { content };
  if (policy?.delete_policy) body.delete_policy = policy.delete_policy;
  if (policy?.max_access && policy.max_access > 0) body.max_access = policy.max_access;
  if (policy?.password) body.password = policy.password;
  if (policy?.pinned) body.pinned = true;

  const res = await fetch(`/api/rooms/${encodeURIComponent(norm)}/items`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...buildAuthHeaders(norm),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await parseError(res);
  const data = (await res.json()) as AddItemResponse;
  saveItemToken(norm, data.item.id, data.item_token);
  return data;
}

export async function uploadFileItem(
  code: string,
  file: File,
  policy?: ItemPolicyInput,
): Promise<AddItemResponse> {
  const norm = normalizeCode(code);
  const form = new FormData();
  form.append('file', file);
  if (policy?.delete_policy) form.append('delete_policy', policy.delete_policy);
  if (policy?.max_access && policy.max_access > 0) form.append('max_access', String(policy.max_access));
  if (policy?.password) form.append('password', policy.password);
  if (policy?.pinned) form.append('pinned', '1');

  const res = await fetch(`/api/rooms/${encodeURIComponent(norm)}/items`, {
    method: 'POST',
    headers: buildAuthHeaders(norm),
    body: form,
  });
  if (!res.ok) throw await parseError(res);
  const data = (await res.json()) as AddItemResponse;
  saveItemToken(norm, data.item.id, data.item_token);
  return data;
}

export async function updateItemPolicy(
  code: string,
  itemId: string,
  policy: ItemPolicyInput,
): Promise<ItemDTO> {
  const norm = normalizeCode(code);
  const res = await fetch(
    `/api/rooms/${encodeURIComponent(norm)}/items/${encodeURIComponent(itemId)}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...buildAuthHeaders(norm, itemId),
      },
      body: JSON.stringify(policy),
    },
  );
  if (!res.ok) throw await parseError(res);
  const data = (await res.json()) as { item: ItemDTO };
  return data.item;
}

export async function accessTextItem(
  code: string,
  itemId: string,
  itemPassword?: string,
): Promise<AccessTextResponse> {
  const norm = normalizeCode(code);
  const res = await fetch(
    `/api/rooms/${encodeURIComponent(norm)}/items/${encodeURIComponent(itemId)}/access`,
    {
      method: 'POST',
      headers: buildAuthHeaders(norm, itemId, itemPassword),
    },
  );
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as AccessTextResponse;
}

export async function deleteItem(code: string, itemId: string): Promise<void> {
  const norm = normalizeCode(code);
  const res = await fetch(`/api/rooms/${encodeURIComponent(norm)}/items/${encodeURIComponent(itemId)}`, {
    method: 'DELETE',
    headers: buildAuthHeaders(norm, itemId),
  });
  if (!res.ok) throw await parseError(res);
  removeItemToken(norm, itemId);
}

export async function downloadFileItem(
  code: string,
  itemId: string,
  fileName: string,
  itemPassword?: string,
): Promise<{ burned: boolean }> {
  const norm = normalizeCode(code);
  const res = await fetch(
    `/api/rooms/${encodeURIComponent(norm)}/items/${encodeURIComponent(itemId)}/download`,
    {
      method: 'GET',
      headers: buildAuthHeaders(norm, itemId, itemPassword),
    },
  );
  if (!res.ok) throw await parseError(res);
  const burned = res.headers.get('X-Item-Burned') === '1';
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName || 'download.bin';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { burned };
}

export async function fetchFilePreviewBlob(
  code: string,
  itemId: string,
  itemPassword?: string,
): Promise<{ blob: Blob; burned: boolean }> {
  const norm = normalizeCode(code);
  const res = await fetch(
    `/api/rooms/${encodeURIComponent(norm)}/items/${encodeURIComponent(itemId)}/download`,
    {
      method: 'GET',
      headers: buildAuthHeaders(norm, itemId, itemPassword),
    },
  );
  if (!res.ok) throw await parseError(res);
  const burned = res.headers.get('X-Item-Burned') === '1';
  const blob = await res.blob();
  return { blob, burned };
}
