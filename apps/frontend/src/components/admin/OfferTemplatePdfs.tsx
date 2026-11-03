import { useEffect, useRef, useState } from "react";
import { Download, FileText, FileUp } from "lucide-react";
import type { OfferTemplatePdf } from "@packages/types";
import { api, errorReason } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { ActionMenu, Button } from "@/components/ui";

export default function OfferTemplatePdfs() {
  const { toast } = useToast();
  const [templates, setTemplates] = useState<OfferTemplatePdf[]>([]);
  const [templateBusy, setTemplateBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.offerDocuments.listTemplates().then(setTemplates).catch((error) => {
      toast({ title: "Erreur de chargement des offres types", description: errorReason(error) || undefined, variant: "destructive" });
    });
  }, []);

  const openTemplate = async (template: OfferTemplatePdf, downloadFile = false) => {
    const tab = window.open("", "_blank");
    if (tab) tab.opener = null;
    try {
      const { url } = await api.offerDocuments.templateUrl(template.templateId, downloadFile);
      if (tab) tab.location.href = url;
      else window.open(url, "_blank", "noopener,noreferrer");
    } catch (error) {
      tab?.close();
      toast({ title: "Erreur lors de l'ouverture du PDF", description: errorReason(error) || undefined, variant: "destructive" });
    }
  };

  const uploadTemplate = async (file?: File) => {
    if (!file) return;
    if (file.type !== "application/pdf") {
      toast({ title: "Choisissez un fichier PDF", variant: "destructive" });
      return;
    }
    setTemplateBusy(true);
    try {
      const created = await api.offerDocuments.uploadTemplate(file);
      setTemplates((prev) => [created, ...prev]);
      toast({ title: `« ${created.filename} » ajouté` });
    } catch (error) {
      toast({ title: "Erreur lors du dépôt du PDF", description: errorReason(error) || undefined, variant: "destructive" });
    } finally {
      setTemplateBusy(false);
    }
  };

  const removeTemplate = async (template: OfferTemplatePdf) => {
    if (!window.confirm(`Supprimer « ${template.filename} » ?`)) return;
    try {
      await api.offerDocuments.deleteTemplate(template.templateId);
      setTemplates((prev) => prev.filter((item) => item.templateId !== template.templateId));
      toast({ title: "PDF supprimé" });
    } catch (error) {
      toast({ title: "Erreur lors de la suppression", description: errorReason(error) || undefined, variant: "destructive" });
    }
  };

  return (
    <section className="mt-8 rounded-lg border border-border bg-surface p-4 sm:p-5" aria-labelledby="offer-templates-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="offer-templates-title" className="text-base font-semibold">Offres types en PDF</h2>
          <p className="mt-1 text-sm text-muted-foreground">Déposez vos modèles PDF pour les retrouver ici.</p>
        </div>
        <Button variant="primary" size="md" icon={<FileUp />} disabled={templateBusy} onClick={() => fileInput.current?.click()}>{templateBusy ? "Dépôt…" : "Déposer un PDF"}</Button>
        <input ref={fileInput} type="file" accept="application/pdf,.pdf" className="sr-only" disabled={templateBusy} onChange={(event) => { void uploadTemplate(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} />
      </div>
      {templates.length === 0 ? (
        <p className="mt-4 rounded-lg bg-surface px-3 py-4 text-sm text-muted-foreground">Aucun modèle PDF déposé.</p>
      ) : (
        <ul className="mt-4 divide-y divide-border">
          {templates.map((template) => (
            <li key={template.templateId} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
              <FileText className="h-5 w-5 shrink-0 text-muted-foreground" />
              <button type="button" onClick={() => void openTemplate(template)} className="min-w-0 flex-1 truncate text-left text-sm font-medium text-primary hover:underline" title={template.filename}>{template.filename}</button>
              <span className="hidden whitespace-nowrap text-sm text-muted-foreground sm:inline">{(template.size / (1024 * 1024)).toFixed(1)} Mo</span>
              <Button variant="subtle" size="sm" icon={<Download />} aria-label={`Télécharger ${template.filename}`} onClick={() => void openTemplate(template, true)} />
              <ActionMenu title={template.filename} items={[{ label: "Ouvrir", onClick: () => { void openTemplate(template); } }, { label: "Télécharger", onClick: () => { void openTemplate(template, true); } }, { kind: "separator" }, { label: "Supprimer", variant: "danger", onClick: () => { void removeTemplate(template); } }]} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
