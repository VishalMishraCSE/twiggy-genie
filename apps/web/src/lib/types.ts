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

export type UiCardPayload =
  | {
      kind: "dishes";
      restaurantName: string;
      etaMinutes?: number | null;
      items: Array<{
        dishId: string;
        name: string;
        vegType: string;
        jainFriendly: boolean;
        spiceLevel: number;
        pricePaise: number;
        etaMinutes: number;
        allowed: boolean;
        blockingCode: string | null;
        blockingReason: string | null;
      }>;
    }
  | {
      kind: "restaurants";
      items: Array<{
        id: string;
        name: string;
        cuisine: string;
        rating: number;
        estimatedEtaMinutes: number;
        safeDishCount: number;
        minSafePricePaise: number;
      }>;
    }
  | {
      kind: "bill_preview";
      restaurantName: string;
      status: string;
      etaMinutes?: number | null;
      items: Array<{
        dishId: string;
        name: string;
        vegType: string;
        jainFriendly: boolean;
        spiceLevel: number;
        quantity: number;
        lineTotalPaise: number;
      }>;
      pricing: {
        subtotalPaise: number;
        deliveryFeePaise: number;
        packagingFeePaise: number;
        taxPaise: number;
        totalPaise: number;
        needsHighValueConfirmation: boolean;
      };
    }
  | {
      kind: "order_status";
      orderId: string;
      restaurantName: string;
      status: string;
      totalPaise: number;
      etaMinutes: number;
      canCancel: boolean;
    };

export interface ToolTraceEntry {
  tool: string;
  args: Record<string, unknown>;
  durationMs: number;
  ok: boolean;
  errorCode?: string;
  summary: string;
  attempts: number;
  uiData?: UiCardPayload;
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
  cancelWindowEndsAt?: string | null;
  demoSpeedMultiplier?: number;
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
