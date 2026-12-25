export const BUSINESS_TYPES = ['MANUFACTURER', 'WATER_COMPANY', 'DISTRIBUTOR', 'WHOLESALER', 'RETAILER', 'SMALL_SELLER', 'RO_SERVICE_PROVIDER'] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];
export const PRODUCT_TYPES = ['WATER_BOTTLE', 'WATER_JAR', 'RO_PURIFIER', 'FILTER', 'SPARE_PART', 'ACCESSORY'] as const;
export const SERVICE_TYPES = ['INSTALLATION', 'REPAIR', 'MAINTENANCE', 'FILTER_REPLACEMENT', 'INSPECTION', 'AMC_VISIT'] as const;
export const SUBSCRIPTION_FREQUENCIES = ['DAILY', 'ALTERNATE_DAY', 'WEEKLY', 'MONTHLY', 'CUSTOM'] as const;
export type SubscriptionFrequency = (typeof SUBSCRIPTION_FREQUENCIES)[number];
export const PAYMENT_METHODS = ['ONLINE', 'COD', 'WALLET', 'CREDIT'] as const;
export const TIME_SLOTS = ['06:00-09:00', '09:00-12:00', '12:00-15:00', '15:00-18:00', '18:00-21:00'] as const;
export const BENEFICIARY_TYPES = ['VENDOR', 'SELLER', 'TECHNICIAN', 'DELIVERY_PARTNER'] as const;
export type BeneficiaryType = (typeof BENEFICIARY_TYPES)[number];
export const REPORT_TYPES = [
  'sales', 'vendors', 'sellers', 'distribution', 'production', 'quality', 'inventory', 'services', 'amc', 'finance', 'payouts',
] as const;
export type ReportType = (typeof REPORT_TYPES)[number];
export const KYC_DOCUMENT_TYPES = ['PAN', 'GST_CERTIFICATE', 'IDENTITY_PROOF', 'ADDRESS_PROOF', 'BUSINESS_REGISTRATION', 'CANCELLED_CHEQUE'] as const;

export type ApiScope = 'platform' | 'tenant' | 'customer';

export interface Page<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}
export interface ApiErrorBody {
  statusCode: number;
  code: string;
  message: string;
  details?: unknown;
  requestId?: string;
  timestamp: string;
}
export interface SessionTenant {
  id: string;
  name: string;
  slug: string;
  businessType: BusinessType;
  status: string;
  vendorStatus?: string;
  roles: string[];
  permissions: string[];
}
export interface SessionInfo {
  user: { id: string; fullName: string; email: string | null; phone: string | null; emailVerified: boolean; phoneVerified: boolean };
  platform: { roles: string[]; permissions: string[] } | null;
  customer: { id: string; type: string; permissions: string[] } | null;
  tenants: SessionTenant[];
}
export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}
