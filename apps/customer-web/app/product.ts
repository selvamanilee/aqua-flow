/** Shapes and small sums for products, usable in server and browser code alike. */
export interface Variant { id: string; name: string; sku: string; volumeMl: number | null; packSize: number; mrp: string | null; productInventory: { available: number } | null; productPrices: { priceType: string; minQty: number; price: string }[] }
export interface Product {
  id: string; name: string; slug: string; description: string | null; brand: string | null; productType: string; gstRate: string; isReturnableJar: boolean; jarDeposit: string; attributes: Record<string, string> | null; ratingSum: number; ratingCount: number;
  category: { name: string; slug: string }; vendor: { id: string; displayName: string; slug: string; vendorProfile: { deliveryFee: string; minOrderAmount: string; freeDeliveryAbove: string | null; leadTimeHours: number; acceptsCod: boolean } | null };
  productImages: { id: string; fileId: string; url: string | null; altText: string | null }[]; productVariants: Variant[]; fromPrice?: string; available?: number; productQualityDocuments?: { id: string; title: string; certificate: { certificateNo: string; issuedAt: string } | null }[];
}
export const priceOf = (x: Variant): string => x.productPrices.find((p) => p.priceType === 'RETAIL' && p.minQty === 1)?.price ?? x.productPrices[0]?.price ?? '0';
export const stockOf = (x: Variant): number => x.productInventory?.available ?? 0;
