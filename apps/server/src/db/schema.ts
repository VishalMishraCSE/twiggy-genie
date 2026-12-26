import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const dietEnum = pgEnum("diet", ["veg", "jain", "eggetarian", "nonveg"]);
export const vegTypeEnum = pgEnum("veg_type", ["veg", "egg", "nonveg"]);
export const userRoleEnum = pgEnum("user_role", ["user", "eval"]);
export const orderStatusEnum = pgEnum("order_status", [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
]);

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    name: text("name").notNull(),
    role: userRoleEnum("role").notNull().default("user"),
    address: text("address").notNull(),
    city: text("city").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    diet: dietEnum("diet").notNull().default("veg"),
    allergens: text("allergens").array().notNull().default(sql`ARRAY[]::text[]`),
    defaultBudgetPaise: integer("default_budget_paise"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("users_email_unique").on(t.email),
    index("users_city_idx").on(t.city),
    check(
      "users_budget_positive_check",
      sql`${t.defaultBudgetPaise} IS NULL OR ${t.defaultBudgetPaise} > 0`,
    ),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    csrfTokenHash: text("csrf_token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("sessions_token_hash_unique").on(t.tokenHash),
    index("sessions_user_id_idx").on(t.userId),
  ],
);

export const mcpTokens = pgTable(
  "mcp_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("mcp_tokens_token_hash_unique").on(t.tokenHash),
    index("mcp_tokens_user_id_idx").on(t.userId),
  ],
);

export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(), // Preserves exact dataset IDs: R001..R120
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisine: text("cuisine").notNull(),
    description: text("description").notNull(), // Raw text kept for adversarial tests; omitted by default in tool outputs
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    rating: doublePrecision("rating").notNull(),
    openHours: text("open_hours").notNull(),
    isOpen: boolean("is_open").notNull(),
    priceBand: integer("price_band").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("restaurants_city_cuisine_idx").on(t.city, t.cuisine),
    index("restaurants_city_rating_idx").on(t.city, t.rating),
    index("restaurants_is_open_idx").on(t.isOpen),
    check("restaurants_rating_range_check", sql`${t.rating} >= 0 AND ${t.rating} <= 5`),
    check("restaurants_price_band_check", sql`${t.priceBand} >= 1 AND ${t.priceBand} <= 4`),
  ],
);

export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(), // Preserves exact dataset IDs: D0001..D3000
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    vegType: vegTypeEnum("veg_type").notNull(),
    jainFriendly: boolean("jain_friendly").notNull(),
    spiceLevel: integer("spice_level").notNull(), // Actual dataset range is 0..5
    allergens: text("allergens").array().notNull().default(sql`ARRAY[]::text[]`),
    pricePaise: integer("price_paise").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: doublePrecision("rating").notNull(),
  },
  (t) => [
    index("dishes_restaurant_id_idx").on(t.restaurantId),
    index("dishes_veg_type_price_idx").on(t.vegType, t.pricePaise),
    index("dishes_jain_friendly_idx").on(t.jainFriendly),
    index("dishes_spice_level_idx").on(t.spiceLevel),
    check("dishes_spice_range_check", sql`${t.spiceLevel} >= 0 AND ${t.spiceLevel} <= 5`),
    check("dishes_price_nonneg_check", sql`${t.pricePaise} >= 0`),
    check("dishes_prep_nonneg_check", sql`${t.prepMinutes} >= 0`),
    check("dishes_rating_range_check", sql`${t.rating} >= 0 AND ${t.rating} <= 5`),
  ],
);

export const carts = pgTable(
  "carts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id").references(() => restaurants.id, {
      onDelete: "set null",
    }),
    version: integer("version").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("carts_user_id_unique").on(t.userId),
    check("carts_version_positive_check", sql`${t.version} >= 1`),
  ],
);

export const cartItems = pgTable(
  "cart_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id, { onDelete: "cascade" }),
    quantity: integer("quantity").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("cart_items_cart_dish_unique").on(t.cartId, t.dishId),
    index("cart_items_cart_id_idx").on(t.cartId),
    check("cart_items_quantity_positive_check", sql`${t.quantity} > 0`),
  ],
);

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "restrict" }),
    status: orderStatusEnum("status").notNull().default("PLACED"),
    subtotalPaise: integer("subtotal_paise").notNull(),
    deliveryFeePaise: integer("delivery_fee_paise").notNull(),
    packagingFeePaise: integer("packaging_fee_paise").notNull(),
    taxPaise: integer("tax_paise").notNull(),
    totalPaise: integer("total_paise").notNull(),
    deliveryAddress: text("delivery_address").notNull(),
    deliveryLat: doublePrecision("delivery_lat").notNull(),
    deliveryLng: doublePrecision("delivery_lng").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    delayedExtraMinutes: integer("delayed_extra_minutes").notNull().default(0),
    confirmationTokenHash: text("confirmation_token_hash"),
    scheduleJson: jsonb("schedule_json").$type<Record<string, string>>().notNull(),
    nextTransitionAt: timestamp("next_transition_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("orders_confirmation_token_hash_unique").on(t.confirmationTokenHash),
    index("orders_user_created_idx").on(t.userId, t.createdAt),
    index("orders_next_transition_idx").on(t.nextTransitionAt),
    check("orders_total_nonneg_check", sql`${t.totalPaise} >= 0`),
    check("orders_subtotal_nonneg_check", sql`${t.subtotalPaise} >= 0`),
  ],
);

export const orderConfirmations = pgTable(
  "order_confirmations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    cartVersion: integer("cart_version").notNull(),
    totalPaise: integer("total_paise").notNull(),
    highValueAcked: boolean("high_value_acked").notNull().default(false),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("order_confirmations_token_hash_unique").on(t.tokenHash),
    index("order_confirmations_user_id_idx").on(t.userId),
  ],
);

export const orderItems = pgTable(
  "order_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id, { onDelete: "restrict" }),
    dishNameSnapshot: text("dish_name_snapshot").notNull(),
    unitPricePaise: integer("unit_price_paise").notNull(),
    quantity: integer("quantity").notNull(),
    lineTotalPaise: integer("line_total_paise").notNull(),
    safetySnapshotJson: jsonb("safety_snapshot_json")
      .$type<Record<string, unknown>>()
      .notNull(),
  },
  (t) => [
    index("order_items_order_id_idx").on(t.orderId),
    check("order_items_quantity_positive_check", sql`${t.quantity} > 0`),
    check("order_items_price_nonneg_check", sql`${t.unitPricePaise} >= 0`),
  ],
);

export const orderEvents = pgTable(
  "order_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    seq: integer("seq").notNull(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    status: orderStatusEnum("status").notNull(),
    message: text("message").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("order_events_order_seq_unique").on(t.orderId, t.seq),
    index("order_events_order_id_idx").on(t.orderId),
  ],
);

export const genieFsmStateEnum = pgEnum("genie_fsm_state", [
  "browsing",
  "cart",
  "previewed",
  "awaiting_yes",
  "awaiting_second_yes",
  "placed",
]);

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull().default("New order"),
    fsmState: genieFsmStateEnum("fsm_state").notNull().default("browsing"),
    constraintsJson: jsonb("constraints_json")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    pendingConfirmationId: text("pending_confirmation_id"),
    pendingCartVersion: integer("pending_cart_version"),
    pendingTotalPaise: integer("pending_total_paise"),
    pendingNeedsHighValue: boolean("pending_needs_high_value").notNull().default(false),
    pendingNeedsBudgetAck: boolean("pending_needs_budget_ack").notNull().default(false),
    pendingPreviewExpiresAt: timestamp("pending_preview_expires_at", {
      withTimezone: true,
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("conversations_user_updated_idx").on(t.userId, t.updatedAt)],
);

export const conversationMessages = pgTable(
  "conversation_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    role: text("role").notNull(), // "user" | "assistant" | "system"
    content: text("content").notNull(),
    toolTraceJson: jsonb("tool_trace_json")
      .$type<Array<Record<string, unknown>>>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    fsmStateSnapshot: genieFsmStateEnum("fsm_state_snapshot"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("conversation_messages_conv_created_idx").on(
      t.conversationId,
      t.createdAt,
    ),
  ],
);

export const groupOrders = pgTable(
  "group_orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    hostUserId: uuid("host_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    shareTokenHash: text("share_token_hash").notNull(),
    restaurantId: text("restaurant_id").references(() => restaurants.id, {
      onDelete: "set null",
    }),
    city: text("city").notNull(),
    title: text("title").notNull().default("Group Order"),
    status: text("status").notNull().default("open"), // open | placed | expired
    placedOrderId: uuid("placed_order_id").references(() => orders.id, {
      onDelete: "set null",
    }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("group_orders_share_token_hash_unique").on(t.shareTokenHash),
    index("group_orders_host_user_idx").on(t.hostUserId),
    index("group_orders_expires_at_idx").on(t.expiresAt),
  ],
);

export const groupParticipants = pgTable(
  "group_participants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    groupId: uuid("group_id")
      .notNull()
      .references(() => groupOrders.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    diet: dietEnum("diet").notNull(),
    allergens: text("allergens").array().notNull().default(sql`ARRAY[]::text[]`),
    spendingCapPaise: integer("spending_cap_paise"),
    isHost: boolean("is_host").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("group_participants_group_id_idx").on(t.groupId)],
);

export const groupItems = pgTable(
  "group_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    groupId: uuid("group_id")
      .notNull()
      .references(() => groupOrders.id, { onDelete: "cascade" }),
    participantId: uuid("participant_id")
      .notNull()
      .references(() => groupParticipants.id, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id, { onDelete: "cascade" }),
    quantity: integer("quantity").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("group_items_group_id_idx").on(t.groupId),
    check("group_items_qty_positive_check", sql`${t.quantity} > 0`),
  ],
);
