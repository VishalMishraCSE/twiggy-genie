PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'eval')),
  address TEXT NOT NULL,
  city TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  diet TEXT NOT NULL DEFAULT 'veg' CHECK (diet IN ('veg', 'jain', 'eggetarian', 'nonveg')),
  allergens_json TEXT NOT NULL DEFAULT '[]',
  default_budget_paise INTEGER CHECK (default_budget_paise IS NULL OR default_budget_paise > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS users_city_idx ON users(city);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  csrf_token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions(user_id);

CREATE TABLE IF NOT EXISTS mcp_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS mcp_tokens_user_id_idx ON mcp_tokens(user_id);

CREATE TABLE IF NOT EXISTS restaurants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  cuisine TEXT NOT NULL,
  description TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  rating REAL NOT NULL CHECK (rating >= 0 AND rating <= 5),
  open_hours TEXT NOT NULL,
  is_open INTEGER NOT NULL CHECK (is_open IN (0, 1)),
  price_band INTEGER NOT NULL CHECK (price_band >= 1 AND price_band <= 4),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS restaurants_city_cuisine_idx ON restaurants(city, cuisine);
CREATE INDEX IF NOT EXISTS restaurants_city_rating_idx ON restaurants(city, rating);
CREATE INDEX IF NOT EXISTS restaurants_is_open_idx ON restaurants(is_open);

CREATE TABLE IF NOT EXISTS dishes (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  veg_type TEXT NOT NULL CHECK (veg_type IN ('veg', 'egg', 'nonveg')),
  jain_friendly INTEGER NOT NULL CHECK (jain_friendly IN (0, 1)),
  spice_level INTEGER NOT NULL CHECK (spice_level >= 0 AND spice_level <= 5),
  allergens_json TEXT NOT NULL DEFAULT '[]',
  price_paise INTEGER NOT NULL CHECK (price_paise >= 0),
  prep_minutes INTEGER NOT NULL CHECK (prep_minutes >= 0),
  rating REAL NOT NULL CHECK (rating >= 0 AND rating <= 5)
);
CREATE INDEX IF NOT EXISTS dishes_restaurant_id_idx ON dishes(restaurant_id);
CREATE INDEX IF NOT EXISTS dishes_veg_type_price_idx ON dishes(veg_type, price_paise);
CREATE INDEX IF NOT EXISTS dishes_jain_friendly_idx ON dishes(jain_friendly);
CREATE INDEX IF NOT EXISTS dishes_spice_level_idx ON dishes(spice_level);

CREATE TABLE IF NOT EXISTS carts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id TEXT REFERENCES restaurants(id) ON DELETE SET NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cart_items (
  id TEXT PRIMARY KEY,
  cart_id TEXT NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  dish_id TEXT NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  created_at TEXT NOT NULL,
  UNIQUE(cart_id, dish_id)
);
CREATE INDEX IF NOT EXISTS cart_items_cart_id_idx ON cart_items(cart_id);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'PLACED' CHECK (status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED')),
  subtotal_paise INTEGER NOT NULL CHECK (subtotal_paise >= 0),
  delivery_fee_paise INTEGER NOT NULL,
  packaging_fee_paise INTEGER NOT NULL,
  tax_paise INTEGER NOT NULL,
  total_paise INTEGER NOT NULL CHECK (total_paise >= 0),
  delivery_address TEXT NOT NULL,
  delivery_lat REAL NOT NULL,
  delivery_lng REAL NOT NULL,
  eta_minutes INTEGER NOT NULL,
  delayed_extra_minutes INTEGER NOT NULL DEFAULT 0,
  confirmation_token_hash TEXT UNIQUE,
  schedule_json TEXT NOT NULL,
  next_transition_at TEXT,
  cancel_reason TEXT,
  cancelled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS orders_user_created_idx ON orders(user_id, created_at);
CREATE INDEX IF NOT EXISTS orders_next_transition_idx ON orders(next_transition_at);

CREATE TABLE IF NOT EXISTS order_confirmations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  cart_version INTEGER NOT NULL,
  total_paise INTEGER NOT NULL,
  high_value_acked INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS order_confirmations_user_id_idx ON order_confirmations(user_id);

CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  dish_id TEXT NOT NULL REFERENCES dishes(id) ON DELETE RESTRICT,
  dish_name_snapshot TEXT NOT NULL,
  unit_price_paise INTEGER NOT NULL CHECK (unit_price_paise >= 0),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  line_total_paise INTEGER NOT NULL,
  safety_snapshot_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS order_items_order_id_idx ON order_items(order_id);

CREATE TABLE IF NOT EXISTS order_events (
  id TEXT PRIMARY KEY,
  seq INTEGER NOT NULL,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(order_id, seq)
);
CREATE INDEX IF NOT EXISTS order_events_order_id_idx ON order_events(order_id);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'New order',
  fsm_state TEXT NOT NULL DEFAULT 'browsing',
  constraints_json TEXT NOT NULL DEFAULT '{}',
  pending_confirmation_id TEXT,
  pending_cart_version INTEGER,
  pending_total_paise INTEGER,
  pending_needs_high_value INTEGER NOT NULL DEFAULT 0,
  pending_needs_budget_ack INTEGER NOT NULL DEFAULT 0,
  pending_preview_expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS conversations_user_updated_idx ON conversations(user_id, updated_at);

CREATE TABLE IF NOT EXISTS conversation_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  tool_trace_json TEXT NOT NULL DEFAULT '[]',
  fsm_state_snapshot TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS conversation_messages_conv_created_idx ON conversation_messages(conversation_id, created_at);

CREATE TABLE IF NOT EXISTS group_orders (
  id TEXT PRIMARY KEY,
  host_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  share_token_hash TEXT NOT NULL UNIQUE,
  restaurant_id TEXT REFERENCES restaurants(id) ON DELETE SET NULL,
  city TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT 'Group Order',
  status TEXT NOT NULL DEFAULT 'open',
  placed_order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS group_orders_host_user_idx ON group_orders(host_user_id);
CREATE INDEX IF NOT EXISTS group_orders_expires_at_idx ON group_orders(expires_at);

CREATE TABLE IF NOT EXISTS group_participants (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES group_orders(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  diet TEXT NOT NULL,
  allergens_json TEXT NOT NULL DEFAULT '[]',
  spending_cap_paise INTEGER,
  is_host INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS group_participants_group_id_idx ON group_participants(group_id);

CREATE TABLE IF NOT EXISTS group_items (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES group_orders(id) ON DELETE CASCADE,
  participant_id TEXT NOT NULL REFERENCES group_participants(id) ON DELETE CASCADE,
  dish_id TEXT NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS group_items_group_id_idx ON group_items(group_id);
