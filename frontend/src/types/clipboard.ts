export type WriteMode = 'collaborative' | 'owner_only';
export type DeleteMode = 'owner_only' | 'anyone';
export type ItemDeletePolicy = 'inherit' | 'owner_only' | 'anyone';

export interface RoomDTO {
  code: string;
  write_mode: WriteMode;
  delete_mode: DeleteMode;
  password_protected: boolean;
  total_bytes: number;
  max_room_bytes: number;
  has_content: boolean;
  empty_expires_at: number;
  created_at: number;
  expires_at: number;
}

export interface ItemDTO {
  id: string;
  kind: 'text' | 'file';
  content?: string;
  file_name?: string;
  mime_type?: string;
  size_bytes: number;
  delete_policy: ItemDeletePolicy;
  password_protected: boolean;
  max_access: number;
  access_count: number;
  pinned: boolean;
  content_locked?: boolean;
  created_at: number;
}

export interface ItemPolicyInput {
  delete_policy?: ItemDeletePolicy;
  max_access?: number;
  password?: string;
  clear_password?: boolean;
  pinned?: boolean;
}

export interface RoomPermissions {
  is_owner: boolean;
  can_write: boolean;
  can_delete_room: boolean;
}

export interface CreateRoomRequest {
  write_mode?: WriteMode;
  delete_mode?: DeleteMode;
  password?: string;
  initial_text?: string;
}

export interface UpdateRoomSettingsRequest {
  write_mode?: WriteMode;
  delete_mode?: DeleteMode;
  password?: string;
  clear_password?: boolean;
}

export interface CreateRoomResponse {
  room: RoomDTO;
  owner_token: string;
  item?: ItemDTO;
  item_token?: string;
}

export interface GetRoomResponse {
  room: RoomDTO;
  items: ItemDTO[];
  permissions: RoomPermissions;
  server_time: number;
}

export interface AddItemResponse {
  item: ItemDTO;
  item_token: string;
  total_bytes: number;
  expires_at: number;
}

export interface AccessTextResponse {
  content: string;
  access_count: number;
  max_access: number;
  burned: boolean;
}
