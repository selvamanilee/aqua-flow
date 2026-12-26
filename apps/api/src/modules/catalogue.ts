import { Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Page } from '@aquaflow/types';
import { assertTransition } from '@aquaflow/shared';
import * as v from '@aquaflow/validation';
import { AuditService } from '../core/audit.service';
import { customerId, tenantId, userId } from '../core/auth.guard';
import { CacheService } from '../core/cache.service';
import { asSystem, can, ctx } from '../core/context';
import { crudController, optionalDay } from '../core/crud';
import { Db, inTx, Prisma, ProductStatus, Tx } from '../core/db';
import { badRequest, conflict, found } from '../core/errors';
import { Filter, In, Input, Route } from '../core/http';
import { paginate } from '../core/list';
import { FileService } from './files';
import { NotificationService } from './notifications';
import { uniqueSlug, VendorService } from './vendors';

const currentPrices = () => { const now = new Date(); return { where: { active: true, AND: [{ OR: [{ validFrom: null }, { validFrom: { lte: now } }] }, { OR: [{ validTo: null }, { validTo: { gte: now } }] }] }, select: { priceType: true, minQty: true, price: true }, orderBy: [{ priceType: 'asc' as const }, { minQty: 'asc' as const }] }; };
const publicShape = () => ({
  id: true, name: true, slug: true, description: true, brand: true, productType: true, gstRate: true, isReturnableJar: true, jarDeposit: true, attributes: true, ratingSum: true, ratingCount: true, hsnCode: true,
  category: { select: { id: true, name: true, slug: true } }, vendor: { select: { id: true, displayName: true, slug: true, vendorProfile: { select: { deliveryFee: true, minOrderAmount: true, freeDeliveryAbove: true, leadTimeHours: true, acceptsCod: true } } } },
  productImages: { select: { id: true, fileId: true, url: true, altText: true }, orderBy: { sortOrder: 'asc' as const } },
  productVariants: { where: { active: true }, select: { id: true, name: true, sku: true, volumeMl: true, packSize: true, mrp: true, productInventory: { select: { available: true } }, productPrices: currentPrices() } },
}) satisfies Prisma.ProductSelect;

@Injectable()
export class CatalogueService {
  constructor(private readonly db: Db, private readonly cache: CacheService, private readonly audit: AuditService, private readonly vendors: VendorService, private readonly files: FileService, private readonly notify: NotificationService) {
    cache.registerWarmer('categories', () => this.categories());
    cache.registerWarmer('products', () => this.search(v.catalogueQuery.parse({})));
  }
  categories() { return this.cache.common('categories', 'tree', () => this.db.category.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, slug: true, kind: true, parentId: true, icon: true, description: true } })); }

  search(q: In<typeof v.catalogueQuery>): Promise<Page<any>> {
    const { page, pageSize, category, productType, vendor, postalCode, minPrice, maxPrice, inStock, order } = q;
    const key = JSON.stringify([page, pageSize, q.q?.toLowerCase(), category, productType, vendor, postalCode, minPrice, maxPrice, inStock, order]);
    return this.cache.common('products', `search:${key}`, () => asSystem(async () => {
      const where: Prisma.Sql[] = [Prisma.sql`p.status = 'ACTIVE' AND p.deleted_at IS NULL AND ve.status = 'ACTIVE'`];
      if (q.q) { const like = `%${q.q.replace(/[\\%_]/g, '\\$&')}%`; where.push(Prisma.sql`(to_tsvector('simple', p.name || ' ' || coalesce(p.brand, '') || ' ' || coalesce(p.description, '')) @@ plainto_tsquery('simple', ${q.q}) OR p.name ILIKE ${like} OR p.brand ILIKE ${like})`); }
      if (category) where.push(Prisma.sql`(c.slug = ${category} OR c.parent_id = (SELECT id FROM categories WHERE slug = ${category}))`);
      if (productType) where.push(Prisma.sql`p.product_type = ${productType}::"ProductType"`);
      if (vendor) where.push(Prisma.sql`ve.slug = ${vendor}`);
      if (postalCode) where.push(Prisma.sql`EXISTS (SELECT 1 FROM vendor_service_areas a WHERE a.vendor_id = ve.id AND a.kind = 'DELIVERY' AND a.active AND a.postal_code = ${postalCode})`);
      const having: Prisma.Sql[] = [];
      if (minPrice) having.push(Prisma.sql`min(pp.price) >= ${minPrice}::numeric`);
      if (maxPrice) having.push(Prisma.sql`min(pp.price) <= ${maxPrice}::numeric`);
      if (inStock === 'true') having.push(Prisma.sql`coalesce(sum(pi.available), 0) > 0`);
      const sort = { relevance: Prisma.sql`(coalesce(sum(pi.available), 0) > 0) DESC, p.rating_count DESC`, price_asc: Prisma.sql`min(pp.price) ASC`, price_desc: Prisma.sql`min(pp.price) DESC`, rating: Prisma.sql`(p.rating_sum::numeric / greatest(p.rating_count, 1)) DESC`, newest: Prisma.sql`p.created_at DESC` }[order];
      const rows = await this.db.$queryRaw<{ id: string; price: Prisma.Decimal; available: bigint; total: bigint }[]>`
        SELECT p.id, min(pp.price) AS price, coalesce(sum(pi.available), 0) AS available, count(*) OVER () AS total
        FROM products p JOIN vendors ve ON ve.id = p.vendor_id JOIN categories c ON c.id = p.category_id JOIN product_variants pv ON pv.product_id = p.id AND pv.active
        JOIN product_prices pp ON pp.variant_id = pv.id AND pp.price_type = 'RETAIL' AND pp.min_qty = 1 AND pp.active AND (pp.valid_from IS NULL OR pp.valid_from <= now()) AND (pp.valid_to IS NULL OR pp.valid_to >= now())
        LEFT JOIN product_inventory pi ON pi.variant_id = pv.id
        WHERE ${Prisma.join(where, ' AND ')} GROUP BY p.id ${having.length ? Prisma.sql`HAVING ${Prisma.join(having, ' AND ')}` : Prisma.empty}
        ORDER BY ${sort}, p.id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
      const products = await this.db.product.findMany({ where: { id: { in: rows.map((r) => r.id) } }, select: publicShape() });
      const byId = new Map(products.map((p) => [p.id, p]));
      const total = Number(rows[0]?.total ?? 0);
      // Decimals become strings before caching so that cached and fresh answers are identical.
      return JSON.parse(JSON.stringify({ data: rows.map((r) => ({ ...byId.get(r.id), fromPrice: r.price.toFixed(2), available: Number(r.available) })), meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) } }));
    }), 60);
  }
  async bySlug(slug: string) {
    return found(await this.cache.common('products', `slug:${slug}`, () => asSystem(async () => {
      const p = await this.db.product.findFirst({ where: { slug, status: 'ACTIVE', deletedAt: null, vendor: { status: 'ACTIVE' } }, select: { ...publicShape(), productQualityDocuments: { where: { isPublic: true }, select: { id: true, title: true, certificate: { select: { certificateNo: true, issuedAt: true } } } } } });
      return p && JSON.parse(JSON.stringify(p));
    }), 60), 'Product') as any;
  }
  // Vendor catalogue ---------------------------------------------------------------------------------
  private async savePrices(tx: Tx, variantId: string, tiers: In<typeof v.priceTier>[]): Promise<void> {
    await tx.productPrice.deleteMany({ where: { variantId } });
    await tx.productPrice.createMany({ data: tiers.map((t) => ({ tenantId: tenantId(), variantId, priceType: t.priceType, minQty: t.minQty, price: t.price, validFrom: optionalDay(t.validFrom), validTo: t.validTo ? new Date(optionalDay(t.validTo)!.getTime() + 86_399_999) : null })) }); // the last day is included
  }
  private async addVariantTx(tx: Tx, productId: string, input: In<typeof v.variant>) {
    const { prices, ...data } = input;
    const row = await tx.productVariant.create({ data: { ...data, tenantId: tenantId(), productId } });
    await tx.productInventory.create({ data: { tenantId: tenantId(), variantId: row.id } });
    await this.savePrices(tx, row.id, prices);
    return row;
  }
  create(input: In<typeof v.productCreate>) {
    return inTx(this.db, async (tx) => {
      const vendor = await this.vendors.mine(tx);
      if (['SUSPENDED', 'REJECTED'].includes(vendor.status)) throw conflict('VENDOR_BLOCKED', 'Your business cannot add products at the moment');
      const { variants, ...data } = input;
      found(await tx.category.findUnique({ where: { id: input.categoryId } }), 'Category');
      const product = await tx.product.create({ data: { ...data, tenantId: vendor.tenantId, vendorId: vendor.id, slug: uniqueSlug(input.name), createdById: userId() } });
      for (const variant of variants) await this.addVariantTx(tx, product.id, variant);
      await this.audit.record(tx, 'Product.create', 'Product', product.id, { after: { name: product.name } });
      return this.mine(product.id, tx);
    });
  }
  async mine(id: string, tx: Tx | Db = this.db) { return found(await tx.product.findUnique({ where: { id }, include: { category: true, vendor: { select: { displayName: true } }, productImages: { orderBy: { sortOrder: 'asc' } }, productVariants: { include: { productPrices: true, productInventory: true }, orderBy: { createdAt: 'asc' } } } }), 'Product'); }
  private async change<T>(id: string, action: string, fn: (tx: Tx, p: Awaited<ReturnType<CatalogueService['mine']>>) => Promise<T>): Promise<T> {
    return inTx(this.db, async (tx) => {
      const p = await this.mine(id, tx);
      const result = await fn(tx, p);
      await this.audit.record(tx, `Product.${action}`, 'Product', id, { tenantId: p.tenantId });
      await this.cache.invalidate(tx, 'products');
      return result;
    });
  }
  update(id: string, input: Partial<In<typeof v.product>>) { return this.change(id, 'update', (tx) => tx.product.update({ where: { id }, data: input })); }
  addVariant(id: string, input: In<typeof v.variant>) { return this.change(id, 'variant_add', (tx) => this.addVariantTx(tx, id, input)); }
  async setPrices(variantId: string, input: In<typeof v.prices>) {
    const variant = found(await this.db.productVariant.findUnique({ where: { id: variantId } }), 'Variant');
    if (input.prices.some((p) => Number(p.price) > Number(variant.mrp))) throw badRequest('ABOVE_MRP', 'A price cannot be higher than the MRP');
    if (!input.prices.some((p) => p.priceType === 'RETAIL' && p.minQty === 1)) throw badRequest('RETAIL_PRICE_REQUIRED', 'Add a retail price for a quantity of 1');
    return this.change(variant.productId, 'prices', async (tx) => { await this.savePrices(tx, variantId, input.prices); return tx.productPrice.findMany({ where: { variantId } }); });
  }
  addImage(id: string, input: In<typeof v.productImage>) { return this.change(id, 'image_add', async (tx) => { await this.files.assertUsable(tx, input.fileId); return tx.productImage.create({ data: { ...input, productId: id } }); }); }
  removeImage(id: string, imageId: string) { return this.change(id, 'image_remove', (tx) => tx.productImage.deleteMany({ where: { id: imageId, productId: id } })); }
  setStatus(id: string, to: ProductStatus, reason?: string) {
    return this.change(id, to.toLowerCase(), async (tx, p) => {
      if (p.status === to) return p;
      assertTransition('product', p.status, to);
      const after = await tx.product.update({ where: { id }, data: { status: to, statusReason: reason ?? null } });
      if (ctx().mode === 'platform') await this.notify.notifyTenant(tx, p.tenantId, 'catalog.manage', 'product.moderated', { product: p.name, decision: to.toLowerCase(), remarks: reason }, `/products/${id}`);
      return after;
    });
  }
  remove(id: string) { return this.change(id, 'delete', (tx) => tx.product.update({ where: { id }, data: { deletedAt: new Date(), status: 'INACTIVE' } })); }
  /** Lists a supplier's product under the buyer's own catalogue, linked so that received goods land on it. */
  async importVariant(tx: Tx, buyerTenantId: string, sourceVariantId: string) {
    // Two first receipts of the same product may arrive together: the second waits and then finds the copy of the first.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${buyerTenantId}/${sourceVariantId}`}, 0))`;
    const existing = await tx.productVariant.findFirst({ where: { tenantId: buyerTenantId, sourceVariantId } });
    if (existing) return existing;
    const source = found(await tx.productVariant.findUnique({ where: { id: sourceVariantId }, include: { product: true } }), 'Product');
    const vendor = found(await tx.vendor.findUnique({ where: { tenantId: buyerTenantId } }), 'Vendor');
    const p = source.product;
    const product = await tx.product.create({ data: { tenantId: buyerTenantId, vendorId: vendor.id, categoryId: p.categoryId, name: p.name, slug: uniqueSlug(p.name), description: p.description, brand: p.brand, productType: p.productType, hsnCode: p.hsnCode, gstRate: p.gstRate, isReturnableJar: p.isReturnableJar, jarDeposit: p.jarDeposit, attributes: p.attributes as Prisma.InputJsonValue } });
    const variant = await tx.productVariant.create({ data: { tenantId: buyerTenantId, productId: product.id, sourceVariantId, sku: `R-${source.sku}`, name: source.name, volumeMl: source.volumeMl, packSize: source.packSize, mrp: source.mrp } });
    await tx.productInventory.create({ data: { tenantId: buyerTenantId, variantId: variant.id } });
    await tx.productPrice.create({ data: { tenantId: buyerTenantId, variantId: variant.id, priceType: 'RETAIL', minQty: 1, price: source.mrp } });
    return variant;
  }
}

@ApiTags('Catalogue') @Controller()
export class CatalogueController {
  constructor(private readonly catalogue: CatalogueService, private readonly db: Db, private readonly cache: CacheService, private readonly audit: AuditService) {}
  @Get('search') @Route({ summary: 'Search products on sale, optionally limited to a delivery PIN code', public: true, query: v.catalogueQuery, returns: 'Product' }) search(@Filter() q: In<typeof v.catalogueQuery>) { return this.catalogue.search(q); }
  @Get('categories') @Route({ summary: 'Product categories', public: true, returns: 'Category' }) categories() { return this.catalogue.categories(); }
  @Get('products/by-slug/:slug') @Route({ summary: 'Public product page', public: true, returns: 'Product' }) bySlug(@Param('slug') slug: string) { return this.catalogue.bySlug(slug); }
  @Get('products/:id/reviews') @Route({ summary: 'Published reviews of a product', public: true, paged: true, returns: 'ProductReview' })
  reviews(@Param('id', ParseUUIDPipe) id: string, @Filter() q: v.ListQuery) { return paginate(this.db.productReview, q, { where: { productId: id, status: 'PUBLISHED' }, select: { id: true, rating: true, title: true, body: true, createdAt: true, customer: { select: { name: true } } }, map: (r) => ({ ...r, customer: { name: r.customer.name.split(' ')[0] } }) }); }

  @Get('products') @Route({ summary: 'Products in my catalogue, or all products for platform staff', can: ['catalog.read'], paged: true, returns: 'Product' })
  list(@Filter() q: v.ListQuery) { return paginate(this.db.product, q, { where: { deletedAt: null }, search: ['name', 'brand'], filters: ['status', 'productType', 'categoryId', 'vendorId'], sort: ['name'], include: { category: { select: { name: true } }, vendor: { select: { displayName: true } }, productImages: { select: { id: true, fileId: true, url: true }, orderBy: { sortOrder: 'asc' }, take: 1 }, productVariants: { select: { id: true, name: true, sku: true, mrp: true, active: true, productInventory: { select: { available: true } }, productPrices: { select: { priceType: true, minQty: true, price: true } } } } } }); }
  @Get('products/variants') @Route({ summary: 'Sizes of my products with free stock, for pickers', can: ['catalog.read', 'inventory.read'], paged: true, returns: 'ProductVariant' })
  sizes(@Filter() q: v.ListQuery) { return paginate(this.db.productVariant, q, { where: { active: true, product: { deletedAt: null } }, search: ['sku', 'name', 'product.name'], filters: ['productId'], sort: ['sku'], include: { product: { select: { name: true, productType: true } }, productInventory: { select: { available: true } } } }); }
  @Get('products/:id') @Route({ summary: 'One product with variants, prices and stock', can: ['catalog.read'], returns: 'Product' }) get(@Param('id', ParseUUIDPipe) id: string) { return this.catalogue.mine(id); }
  @Post('products') @Route({ summary: 'Create a product with variants and prices', can: ['catalog.manage'], body: v.productCreate, returns: 'Product' }) create(@Input() b: In<typeof v.productCreate>) { return this.catalogue.create(b); }
  @Patch('products/:id') @Route({ summary: 'Update product details', can: ['catalog.manage'], body: v.product.partial(), returns: 'Product' })
  update(@Param('id', ParseUUIDPipe) id: string, @Input() b: Partial<In<typeof v.product>>) { return this.catalogue.update(id, b); }
  @Delete('products/:id') @Route({ summary: 'Remove a product from sale', can: ['catalog.manage'], status: 204 }) async remove(@Param('id', ParseUUIDPipe) id: string) { await this.catalogue.remove(id); }
  @Post('products/:id/variants') @Route({ summary: 'Add a variant', can: ['catalog.manage'], body: v.variant, returns: 'ProductVariant' }) addVariant(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.variant>) { return this.catalogue.addVariant(id, b); }
  @Put('products/variants/:id/prices') @Route({ summary: 'Replace retail and wholesale price tiers', can: ['catalog.manage'], body: v.prices, returns: 'ProductPrice' }) prices(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.prices>) { return this.catalogue.setPrices(id, b); }
  @Post('products/:id/images') @Route({ summary: 'Add an image', can: ['catalog.manage'], body: v.productImage, returns: 'ProductImage' }) image(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.productImage>) { return this.catalogue.addImage(id, b); }
  @Delete('products/:id/images/:imageId') @Route({ summary: 'Remove an image', can: ['catalog.manage'], status: 204 }) async removeImage(@Param('id', ParseUUIDPipe) id: string, @Param('imageId', ParseUUIDPipe) imageId: string) { await this.catalogue.removeImage(id, imageId); }
  @Post('products/:id/submit') @Route({ summary: 'Send a product for review', can: ['catalog.manage'], returns: 'Product' }) submit(@Param('id', ParseUUIDPipe) id: string) { return this.catalogue.setStatus(id, 'PENDING_REVIEW'); }
  @Post('products/:id/status') @Route({ summary: 'Pause or resume sale of an approved product', can: ['catalog.manage'], body: v.productStatus, returns: 'Product' }) async status(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.productStatus>) {
    const p = await this.catalogue.mine(id);
    if (!['ACTIVE', 'INACTIVE'].includes(p.status)) throw conflict('NOT_APPROVED', 'This product must be approved first');
    return this.catalogue.setStatus(id, b.status);
  }
  @Post('products/:id/moderate') @Route({ summary: 'Approve or reject a product', can: ['catalog.moderate'], body: v.productModeration, returns: 'Product' }) moderate(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.productModeration>) { return this.catalogue.setStatus(id, b.decision, b.reason); }

  @Post('products/:id/reviews') @Route({ summary: 'Review a delivered product', can: ['orders.place'], body: v.productReview, returns: 'ProductReview' })
  review(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.productReview>) {
    return inTx(this.db, async (tx) => {
      const item = await tx.orderItem.findFirst({ where: { id: b.orderItemId, variant: { productId: id }, order: { customerId: customerId() }, vendorOrder: { status: 'DELIVERED' } }, include: { vendorOrder: true } });
      if (!item) throw badRequest('NOT_PURCHASED', 'You can review a product after it has been delivered');
      const row = await tx.productReview.create({ data: { productId: id, customerId: customerId(), orderItemId: item.id, rating: b.rating, title: b.title, body: b.body } });
      await tx.product.update({ where: { id }, data: { ratingSum: { increment: b.rating }, ratingCount: { increment: 1 } } });
      await tx.vendor.update({ where: { id: item.vendorOrder.vendorId }, data: { ratingSum: { increment: b.rating }, ratingCount: { increment: 1 } } });
      await this.cache.invalidate(tx, 'products', 'vendors');
      return row;
    });
  }
  @Get('reviews') @Route({ summary: 'Reviews to moderate', can: ['catalog.moderate', 'catalog.read'], paged: true, returns: 'ProductReview' })
  allReviews(@Filter() q: v.ListQuery) { return paginate(this.db.productReview, q, { where: ctx().mode === 'tenant' ? { product: { tenantId: tenantId() } } : {}, search: ['title', 'body', 'product.name'], filters: ['status', 'rating'], include: { product: { select: { name: true, vendor: { select: { displayName: true } } } }, customer: { select: { name: true } } } }); }
  @Patch('reviews/:id') @Route({ summary: 'Hide or publish a review', can: ['catalog.moderate'], body: v.reviewStatus, returns: 'ProductReview' })
  moderateReview(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.reviewStatus>) {
    return inTx(this.db, async (tx) => {
      const r = found(await tx.productReview.findUnique({ where: { id }, include: { product: true } }), 'Review');
      if (r.status !== b.status) { const sign = b.status === 'PUBLISHED' ? 1 : -1; const data = { ratingSum: { increment: sign * r.rating }, ratingCount: { increment: sign } }; await tx.product.update({ where: { id: r.productId }, data }); await tx.vendor.update({ where: { id: r.product.vendorId }, data }); }
      const after = await tx.productReview.update({ where: { id }, data: b });
      await this.audit.record(tx, 'ProductReview.moderate', 'ProductReview', id, { after: b, tenantId: r.product.tenantId });
      await this.cache.invalidate(tx, 'products');
      return after;
    });
  }
}
export const AdminCategoriesController = crudController({ path: 'admin/categories', tag: 'Catalogue', model: 'Category', label: 'category', read: ['catalog.moderate', 'catalog.read'], write: ['catalog.moderate'], schema: v.category, tenant: false, cacheTag: 'categories', list: { search: ['name', 'slug'], filters: ['active', 'kind'], sort: ['name', 'sortOrder'], orderBy: [{ sortOrder: 'asc' }], include: { parent: { select: { name: true } } } } });

const ownScope = (row: any) => { if (ctx().mode === 'tenant') return { ...row, tenantId: tenantId() }; if (!can('orders.manage')) throw badRequest('TENANT_REQUIRED', 'Choose a business account first'); return row; };
export const PromotionsController = crudController({ path: 'promotions', tag: 'Promotions', model: 'Promotion', label: 'promotion', read: ['catalog.read'], write: ['catalog.manage'], schema: v.promotion, list: { search: ['name'], filters: ['active'], sort: ['startsAt'] } });
export const CouponsController = crudController({ path: 'coupons', tag: 'Promotions', model: 'Coupon', label: 'coupon', read: ['catalog.read', 'orders.manage'], write: ['catalog.manage', 'orders.manage'], schema: v.coupon, tenant: false, list: { search: ['code'], filters: ['active', 'type'], sort: ['code', 'startsAt', 'usedCount'] }, prepare: async (_tx, input, id) => (id ? input : ownScope(input)) });
