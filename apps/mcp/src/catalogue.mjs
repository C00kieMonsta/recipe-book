import * as schemas from "@packages/types";
import { z } from "zod";

const route = (method, path, schema, description, upload = false) => ({
  method,
  path,
  schema,
  description,
  upload,
});
const crud = (resource, create, update, { get = true } = {}) => [
  route("GET", `/${resource}`, undefined, `List ${resource}`),
  ...(get
    ? [route("GET", `/${resource}/:id`, undefined, `Get ${resource} by id`)]
    : []),
  route("POST", `/${resource}`, schemas[create], `Create ${resource}`),
  route("PATCH", `/${resource}/:id`, schemas[update], `Update ${resource}`),
  route("DELETE", `/${resource}/:id`, undefined, `Delete ${resource}`),
];

// Static routes precede parameter routes, as in the Nest controllers.
export const routes = [
  route("GET", "/invoice-prices", undefined, "Read ingredient HTVA price proposals from imported supplier invoice lines"),
  route("POST", "/invoice-prices/read/:entryId", z.object({}).strict(), "Read detailed product lines from an existing supplier invoice PDF"),
  route("POST", "/invoice-prices/import", schemas.invoicePriceImportSchema, "Import detailed Odoo supplier bill lines for ingredient prices"),
  route("POST", "/invoice-prices/apply", schemas.invoicePriceApplySchema, "Apply reviewed invoice line price using confirmed total quantity"),
  route("GET", "/supplier-prices", undefined, "List supplier product links and latest normalized HTVA prices"),
  route("POST", "/supplier-prices", schemas.supplierPriceLinkSchema, "Link ingredient to exact supplier product and pack size"),
  route("GET", "/christmas-orders", undefined, "List 2026 Christmas menu orders"),
  route("POST", "/christmas-orders", schemas.christmasOrderSchema, "Create a Christmas order; same sourceKey is idempotent"),
  route("PUT", "/christmas-orders/:id", schemas.christmasOrderUpdateSchema, "Update Christmas order with expectedUpdatedAt"),
  route(
    "GET",
    "/ingredients/duplicates",
    undefined,
    "Find duplicate ingredients",
  ),
  route(
    "POST",
    "/ingredients/import",
    z.array(schemas.importIngredientRowSchema).max(2000),
    "Import ingredients. Query: mode=all|prices, supplier",
  ),
  route(
    "POST",
    "/ingredients/merge",
    schemas.mergeIngredientsSchema,
    "Merge ingredients and rewrite their references",
  ),
  ...crud(
    "ingredients",
    "createIngredientRequestSchema",
    "updateIngredientRequestSchema",
  ),
  route(
    "POST",
    "/recipes/import",
    z.array(z.record(z.string(), z.unknown())).max(2000),
    "Import recipe rows",
  ),
  route(
    "POST",
    "/recipes/upload-photo",
    undefined,
    "Upload a recipe photo",
    true,
  ),
  ...crud("recipes", "createRecipeRequestSchema", "updateRecipeRequestSchema"),
  ...crud("events", "createEventRequestSchema", "updateEventRequestSchema"),
  route(
    "POST",
    "/events/:id/lines",
    schemas.addEventLineSchema,
    "Add a recipe line",
  ),
  route(
    "PATCH",
    "/events/:id/lines/:lineId",
    schemas.patchEventLineSchema,
    "Edit a recipe line",
  ),
  route(
    "PUT",
    "/events/:id/lines",
    schemas.putEventLinesSchema,
    "Replace event recipe lines",
  ),
  route(
    "DELETE",
    "/events/:id/lines/:lineId",
    undefined,
    "Remove a recipe line",
  ),
  route(
    "POST",
    "/events/:id/tasks",
    schemas.addEventTaskSchema,
    "Add an event task",
  ),
  route(
    "PATCH",
    "/events/:id/tasks/:taskId",
    schemas.patchEventTaskSchema,
    "Edit an event task",
  ),
  route(
    "POST",
    "/events/:id/tasks/:taskId/transfer",
    schemas.transferEventTaskSchema,
    "Transfer a task to another event",
  ),
  route(
    "DELETE",
    "/events/:id/tasks/:taskId",
    undefined,
    "Remove an event task",
  ),
  route(
    "POST",
    "/events/:id/attachments",
    undefined,
    "Upload an event attachment",
    true,
  ),
  route(
    "PATCH",
    "/events/:id/attachments/:attachmentId",
    schemas.renameAttachmentSchema,
    "Rename an attachment",
  ),
  route(
    "DELETE",
    "/events/:id/attachments/:attachmentId",
    undefined,
    "Remove an attachment",
  ),
  route(
    "GET",
    "/events/:id/attachments/:attachmentId/url",
    undefined,
    "Get an attachment download URL",
  ),
  ...crud(
    "grocery-lists",
    "createGroceryListSchema",
    "updateGroceryListSchema",
  ),
  ...crud("clients", "createClientSchema", "updateClientSchema"),
  route(
    "POST",
    "/clients/:id/instantiate",
    schemas.instantiateSchema,
    "Create events from a client template",
  ),
  route(
    "POST",
    "/clients/:id/link-events",
    schemas.linkEventsSchema,
    "Link events to a client",
  ),
  ...crud("offers", "createOfferSchema", "updateOfferSchema", { get: false }),
  route(
    "GET",
    "/offer-documents/templates",
    undefined,
    "List brochure PDF templates",
  ),
  route(
    "POST",
    "/offer-documents/templates",
    undefined,
    "Upload a brochure PDF template",
    true,
  ),
  route(
    "GET",
    "/offer-documents/templates/:id/url",
    undefined,
    "Get a template download URL",
  ),
  route(
    "DELETE",
    "/offer-documents/templates/:id",
    undefined,
    "Delete a PDF template",
  ),
  route(
    "POST",
    "/offer-documents/import-2026",
    undefined,
    "Import the 2026 brochures",
  ),
  ...crud(
    "offer-documents",
    "createOfferDocumentSchema",
    "updateOfferDocumentSchema",
  ),
  route(
    "POST",
    "/offer-documents/:id/duplicate",
    schemas.duplicateOfferDocumentSchema,
    "Duplicate a brochure",
  ),
  route(
    "POST",
    "/offer-documents/:id/sections/:sectionId/offer",
    undefined,
    "Cost a brochure section",
  ),
  route(
    "POST",
    "/ledger/lock",
    schemas.lockMonthSchema,
    "Lock an accounting month",
  ),
  route(
    "POST",
    "/ledger/unlock",
    schemas.unlockMonthSchema,
    "Unlock an accounting month",
  ),
  route(
    "POST",
    "/ledger/import",
    z.object({ rows: z.array(z.unknown()).min(1).max(2000) }).strict(),
    "Import invoices. Invalid rows are reported by the API without rejecting valid rows",
  ),
  route("POST", "/ledger/inbox/upload", undefined, "Upload an invoice", true),
  route("POST", "/ledger/purchases/import", schemas.purchaseImportSchema, "Import/reconcile up to 50 supplier bills from Odoo export without replacing existing invoice figures"),
  route(
    "POST",
    "/ledger/inbox/extract",
    z.object({ inboxId: z.string().min(1) }).strict(),
    "Extract an invoice",
  ),
  route(
    "POST",
    "/ledger/inbox/extract-batch",
    z.object({ inboxId: z.string().min(1) }).strict(),
    "Extract all invoices in an uploaded file",
  ),
  route(
    "POST",
    "/ledger/inbox/confirm",
    schemas.inboxConfirmSchema,
    "Confirm an extracted invoice",
  ),
  route(
    "DELETE",
    "/ledger/inbox/:inboxId",
    undefined,
    "Delete an invoice from the inbox",
  ),
  ...crud("ledger", "createLedgerEntrySchema", "patchLedgerEntrySchema"),
  route(
    "PUT",
    "/ledger/:id",
    schemas.createLedgerEntrySchema,
    "Replace a ledger entry",
  ),
  route(
    "GET",
    "/ledger/:id/attachment/url",
    undefined,
    "Get an invoice download URL",
  ),
  route("GET", "/stock", undefined, "Get stock balances and movements"),
  route(
    "POST",
    "/stock/movements",
    schemas.stockMovementRequestSchema,
    "Record a stock movement",
  ),
  route(
    "POST",
    "/stock/receipts",
    schemas.stockReceiptRequestSchema,
    "Record a stock receipt",
  ),
  route(
    "POST",
    "/stock/events/:id/consume",
    undefined,
    "Consume stock for an event",
  ),
  route(
    "POST",
    "/planning/preview",
    schemas.scheduleOptionsSchema,
    "Preview a production schedule without saving it",
  ),
  route(
    "POST",
    "/planning/apply",
    schemas.applyScheduleSchema,
    "Apply a production schedule using its fingerprint",
  ),
  route("GET", "/settings", undefined, "Read application settings"),
  route(
    "PATCH",
    "/settings",
    schemas.updateSettingsRequestSchema,
    "Update application settings",
  ),
  route(
    "GET",
    "/settings/logs",
    undefined,
    "Search backend logs. Query: level, q, limit",
  ),
  route(
    "POST",
    "/settings/brand/:kind",
    undefined,
    "Upload logo or banner",
    true,
  ),
  route("DELETE", "/settings/brand/:kind", undefined, "Delete logo or banner"),
];

export function findRoute(method, path) {
  if (!/^\/(?:[a-zA-Z0-9_-]+\/?)*$/.test(path) || path.endsWith("/"))
    throw new Error(
      "Use a relative API path such as /ingredients or /events/<id>. Pass query parameters separately.",
    );
  if (method === "GET" && path === "/recipes/photo")
    throw new Error("Binary image downloads are outside the MCP catalogue");
  const match = routes.find(
    (entry) =>
      entry.method === method &&
      new RegExp(
        `^${entry.path.replace(/:[a-zA-Z]+/g, "[a-zA-Z0-9_-]+")}$`,
      ).test(path),
  );
  if (!match)
    throw new Error(
      `Unsupported API route: ${method} ${path}. Use api_routes to discover supported operations.`,
    );
  return match;
}

export function catalogue(resource, includeSchemas = false, readOnly = false) {
  return routes
    .filter(
      (entry) =>
        (!resource || entry.path.split("/")[1] === resource) &&
        (!readOnly || entry.method === "GET"),
    )
    .map(({ schema, ...entry }) => ({
      ...entry,
      ...(includeSchemas && schema
        ? {
            bodySchema: z.toJSONSchema(schema, {
              io: "input",
              unrepresentable: "any",
            }),
          }
        : {}),
    }));
}
