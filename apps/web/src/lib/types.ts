export interface SafeUser {
  id: string;
  email: string;
  name: string;
  role: "user" | "eval";
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  defaultBudgetPaise: number | null;
  defaultBudgetRupees: number | null;
}

export interface CartItemView {
  dishId: string;
  name: string;
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  quantity: number;
  unitPricePaise: number;
  unitPriceRupees: number;
  lineTotalPaise: number;
  lineTotalRupees: number;
  safety: {
    allowed: boolean;
    code: string | null;
    blockingReasons: string[];
    disclaimer: string;
  };
}

export interface CartView {
  cartId: string | null;
  version: number;
  restaurant: {
    id: string;
    name: string;
    city: string;
    openHours: string;
    isOpenNow: boolean;
    etaMinutes: number | null;
  } | null;
  items: CartItemView[];
  pricing: {
    subtotalPaise: number;
    deliveryFeePaise: number;
    packagingFeePaise: number;
    taxPaise: number;
    totalPaise: number;
    needsHighValueConfirmation: boolean;
    subtotalRupees: number;
    deliveryFeeRupees: number;
    packagingFeeRupees: number;
    taxRupees: number;
    totalRupees: number;
  };
}

export interface ToolTraceEntry {
  tool: string;
  args: Record<string, unknown>;
  durationMs: number;
  ok: boolean;
  errorCode?: string;
  summary: string;
  attempts: number;
}

export interface ChatMessageView {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolTrace: ToolTraceEntry[];
  fsmState?: string;
  createdAt?: string;
}

export interface OrderSummary {
  id: string;
  restaurantId: string;
  restaurantName: string;
  status: string;
  canCancel: boolean;
  totalPaise: number;
  totalRupees: number;
  etaMinutes: number;
  delayedExtraMinutes: number;
  createdAt: string;
}

export interface OrderDetail extends OrderSummary {
  subtotalPaise: number;
  deliveryFeePaise: number;
  packagingFeePaise: number;
  taxPaise: number;
  deliveryAddress: string;
  cancelReason: string | null;
  cancelledAt: string | null;
  items: Array<{
    dishId: string;
    name: string;
    unitPricePaise: number;
    quantity: number;
    lineTotalPaise: number;
    safety?: Record<string, unknown>;
  }>;
  events: Array<{
    seq: number;
    status: string;
    message: string;
    createdAt: string;
  }>;
  disclaimer: string;
}
