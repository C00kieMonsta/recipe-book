import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, UploadedFile, UseGuards, UseInterceptors, Query } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { createOfferDocumentSchema, duplicateOfferDocumentSchema, updateOfferDocumentSchema } from "@packages/types";
import { AdminGuard } from "../auth/admin.guard";
import { MAX_OFFER_TEMPLATE_PDF_BYTES, OfferDocumentsService } from "./offer-documents.service";

@UseGuards(AdminGuard)
@Controller("admin/offer-documents")
export class OfferDocumentsController {
  constructor(private documents: OfferDocumentsService) {}

  @Get()
  async list() {
    return this.documents.getAll();
  }

  @Get("templates")
  async listTemplates() {
    return this.documents.listTemplates();
  }

  @Post("templates")
  @UseInterceptors(FileInterceptor("file", {
    limits: { fileSize: MAX_OFFER_TEMPLATE_PDF_BYTES, files: 1 },
    fileFilter: (_req, file, cb) => cb(null, file.mimetype === "application/pdf"),
  }))
  async uploadTemplate(@UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException("Choisissez un fichier PDF");
    return this.documents.uploadTemplate(file);
  }

  @Get("templates/:id/url")
  async templateUrl(@Param("id") id: string, @Query("download") download?: string) {
    return { url: await this.documents.templateUrl(id, download === "true") };
  }

  @Delete("templates/:id")
  async deleteTemplate(@Param("id") id: string) {
    await this.documents.deleteTemplate(id);
    return { ok: true };
  }

  @Post("import-2026")
  async import2026() {
    return this.documents.importFixture();
  }

  @Post()
  async create(@Body() body: unknown) {
    const parsed = createOfferDocumentSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.documents.create(parsed.data);
  }

  @Get(":id")
  async get(@Param("id") id: string) {
    return this.documents.get(id);
  }

  @Patch(":id")
  async update(@Param("id") id: string, @Body() body: unknown) {
    const parsed = updateOfferDocumentSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.documents.update(id, parsed.data);
  }

  @Delete(":id")
  async delete(@Param("id") id: string) {
    await this.documents.delete(id);
    return { ok: true };
  }

  @Post(":id/duplicate")
  async duplicate(@Param("id") id: string, @Body() body: unknown) {
    const parsed = duplicateOfferDocumentSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.documents.duplicate(id, parsed.data);
  }

  @Post(":id/sections/:sectionId/offer")
  async costSection(@Param("id") id: string, @Param("sectionId") sectionId: string) {
    return this.documents.costSection(id, sectionId);
  }
}
