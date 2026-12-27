export const TWIGGY_ERROR_CODES = [
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "NOT_FOUND",
  "VALIDATION_ERROR",
  "ALLERGEN_BLOCKED",
  "DIET_BLOCKED",
  "DATA_MISSING_BLOCKED",
  "BUDGET_EXCEEDED",
  "OUT_OF_CITY",
  "RESTAURANT_CLOSED",
  "RESTAURANT_NOT_FOUND",
  "DISH_NOT_FOUND",
  "CART_EMPTY",
  "CART_RESTAURANT_CONFLICT",
  "CART_ITEM_NOT_FOUND",
  "CART_CHANGED",
  "CONFIRMATION_REQUIRED",
  "CONFIRMATION_INVALID",
  "CONFIRMATION_EXPIRED",
  "CONFIRMATION_ALREADY_USED",
  "HIGH_VALUE_ACK_REQUIRED",
  "ORDER_NOT_FOUND",
  "CANCEL_NOT_ALLOWED",
  "INVALID_ORDER_TRANSITION",
  "RATE_LIMITED",
  "CONFLICT",
  "INTERNAL_ERROR",
] as const;

export type TwiggyErrorCode = (typeof TWIGGY_ERROR_CODES)[number];

export interface TwiggyErrorPayload {
  code: TwiggyErrorCode;
  message: string;
  nextStep: string;
  details?: Record<string, unknown>;
}

const DEFAULT_HTTP_STATUS: Record<TwiggyErrorCode, number> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION_ERROR: 400,
  ALLERGEN_BLOCKED: 422,
  DIET_BLOCKED: 422,
  DATA_MISSING_BLOCKED: 422,
  BUDGET_EXCEEDED: 422,
  OUT_OF_CITY: 422,
  RESTAURANT_CLOSED: 409,
  RESTAURANT_NOT_FOUND: 404,
  DISH_NOT_FOUND: 404,
  CART_EMPTY: 400,
  CART_RESTAURANT_CONFLICT: 409,
  CART_ITEM_NOT_FOUND: 404,
  CART_CHANGED: 409,
  CONFIRMATION_REQUIRED: 400,
  CONFIRMATION_INVALID: 400,
  CONFIRMATION_EXPIRED: 410,
  CONFIRMATION_ALREADY_USED: 409,
  HIGH_VALUE_ACK_REQUIRED: 409,
  ORDER_NOT_FOUND: 404,
  CANCEL_NOT_ALLOWED: 409,
  INVALID_ORDER_TRANSITION: 409,
  RATE_LIMITED: 429,
  CONFLICT: 409,
  INTERNAL_ERROR: 500,
};

export class TwiggyDomainError extends Error {
  public readonly code: TwiggyErrorCode;
  public readonly nextStep: string;
  public readonly httpStatus: number;
  public readonly details?: Record<string, unknown>;

  constructor(
    code: TwiggyErrorCode,
    message: string,
    nextStep: string,
    details?: Record<string, unknown>,
    httpStatus?: number,
  ) {
    super(message);
    this.name = "TwiggyDomainError";
    this.code = code;
    this.nextStep = nextStep;
    this.httpStatus = httpStatus ?? DEFAULT_HTTP_STATUS[code];
    this.details = details;
  }

  toPayload(): TwiggyErrorPayload {
    return {
      code: this.code,
      message: this.message,
      nextStep: this.nextStep,
      ...(this.details !== undefined ? { details: this.details } : {}),
    };
  }
}

export function createErrorPayload(
  code: TwiggyErrorCode,
  message: string,
  nextStep: string,
  details?: Record<string, unknown>,
): TwiggyErrorPayload {
  return {
    code,
    message,
    nextStep,
    ...(details !== undefined ? { details } : {}),
  };
}
