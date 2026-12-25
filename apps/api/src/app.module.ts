import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { contextMiddleware } from './core/context';
import { CoreModule } from './core/core.module';
import * as amc from './modules/amc';
import * as auth from './modules/auth';
import * as catalogue from './modules/catalogue';
import * as commerce from './modules/commerce';
import * as compliance from './modules/compliance';
import * as deliveries from './modules/deliveries';
import * as distribution from './modules/distribution';
import * as files from './modules/files';
import * as finance from './modules/finance';
import * as inventory from './modules/inventory';
import * as notifications from './modules/notifications';
import * as payments from './modules/payments';
import * as platform from './modules/platform';
import * as production from './modules/production';
import * as reports from './modules/reports';
import * as services from './modules/services';
import * as settlements from './modules/settlements';
import { StockService } from './modules/stock';
import * as subscriptions from './modules/subscriptions';
import * as support from './modules/support';
import * as tenancy from './modules/tenancy';
import * as vendors from './modules/vendors';

/** A modular monolith: each file under modules/ owns one business area and exposes its services to the others. */
@Module({
  imports: [CoreModule],
  providers: [
    notifications.MessagingProvider, notifications.NotificationService, auth.AuthService, tenancy.MemberService, files.FileService, vendors.VendorService, compliance.ComplianceService, StockService,
    catalogue.CatalogueService, finance.LedgerService, finance.InvoiceService, finance.WalletService, payments.PaymentService, commerce.PricingService, commerce.OrderService, commerce.CartService, settlements.SettlementService,
    deliveries.DeliveryService, services.ServiceJobService, amc.AmcService, production.ProductionService, inventory.JarService, distribution.DistributionService, subscriptions.SubscriptionService, reports.ReportService, support.SupportService, platform.PlatformService,
  ],
  controllers: [
    platform.HealthController, auth.AuthController, tenancy.UsersController, tenancy.RolesController, tenancy.TenantsController, tenancy.OrganizationsController, tenancy.BranchesController, tenancy.WarehousesController,
    files.FilesController, vendors.VendorRegistrationController, vendors.VendorsController, compliance.ComplianceController, compliance.ComplianceRequirementsController,
    catalogue.CatalogueController, catalogue.AdminCategoriesController, catalogue.PromotionsController, catalogue.CouponsController,
    commerce.CartController, commerce.OrdersController, commerce.VendorOrdersController, commerce.CustomersController, commerce.CorporateAccountsController, commerce.CorporateContractsController,
    payments.PaymentsController, finance.FinanceController, finance.ExpensesController, finance.CommissionRulesController, finance.CommissionsController,
    settlements.VendorSettlementsController, settlements.SellerSettlementsController, settlements.TechnicianPayoutsController, settlements.DeliveryPartnerPayoutsController, settlements.PayoutsController,
    deliveries.DeliveriesController, deliveries.DeliveryPartnersController, deliveries.VehiclesController,
    services.ServiceCatalogController, services.ServiceCategoriesController, services.ServiceBookingsController, services.ServiceJobsController, services.TechniciansController, amc.AmcPlansController, amc.AmcContractsController, amc.WarrantiesController,
    production.ProductionUnitsController, production.ProductionLinesController, production.RawMaterialsController, production.QualityParametersController, production.ProductionController, production.QualityController,
    inventory.InventoryController, inventory.JarsController, distribution.DistributionController, distribution.DistributionRoutesController, distribution.SuppliersController, distribution.PurchaseOrdersController,
    subscriptions.SubscriptionsController, subscriptions.HolidaysController, reports.ReportsController, support.SupportController,
    notifications.NotificationsController, notifications.NotificationTemplatesController, platform.PlatformController, platform.AuditController, platform.FeatureFlagsController, platform.IntegrationsController,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void { consumer.apply(contextMiddleware).forRoutes('{*path}'); }
}
