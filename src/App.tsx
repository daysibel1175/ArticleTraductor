import React, { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { 
  Languages, 
  ArrowRight, 
  Globe, 
  Loader2, 
  ExternalLink, 
  AlertCircle,
  Check,
  History,
  Coins,
  Copy,
  Download,
  CheckCircle2,
  Image as ImageIcon,
  FileArchive
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import JSZip from "jszip";
import { saveAs } from "file-saver";
import { editorialAgentTranslate, visualAgentProcess } from "./services/geminiService";

interface ArticleData {
  title: string;
  content: string;
}

interface VisualTask {
  id: number;
  originalUrl: string;
  result: any;
  status: "pending" | "processing" | "done" | "error";
}

const LANGUAGES = [
  { name: "Spanish", code: "es", label: "Español" },
  { name: "Portuguese", code: "pt", label: "Portugués" },
];

export default function App() {
  const [url, setUrl] = useState("");
  const [sourceLang, setSourceLang] = useState("Portuguese");
  const [targetLang, setTargetLang] = useState("Spanish");
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<"idle" | "fetching" | "translating" | "visual_processing" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const [article, setArticle] = useState<ArticleData | null>(null);
  const [translatedContent, setTranslatedContent] = useState<string | null>(null);
  const [visualTasks, setVisualTasks] = useState<VisualTask[]>([]);
  const [copied, setCopied] = useState(false);
  const [selectedImage, setSelectedImage] = useState<string | null>(null);

  const swapLanguages = () => {
    setSourceLang(targetLang);
    setTargetLang(sourceLang);
  };

  const copyToClipboard = async () => {
    if (!translatedContent) return;
    try {
      await navigator.clipboard.writeText(translatedContent);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Failed to copy!", err);
    }
  };

  const handleDownloadMd = () => {
    if (!translatedContent) return;
    const element = document.createElement("a");
    const file = new Blob([translatedContent], { type: "text/markdown" });
    element.href = URL.createObjectURL(file);
    element.download = `articulo_traducido_${new Date().getTime()}.md`;
    document.body.appendChild(element);
    element.click();
    document.body.removeChild(element);
  };

  const handleDownloadZip = async () => {
    if (visualTasks.length === 0) return;
    const zip = new JSZip();

    // 1. Add Processed Images ONLY
    const visualFolder = zip.folder("imagenes_traducidas");
    let hasImages = false;
    for (const task of visualTasks) {
      if (task.status === "done" && task.result?.dataUrl) {
        const base64Data = task.result.dataUrl.split(",")[1];
        visualFolder?.file(`imagen_${task.id}.jpg`, base64Data, { base64: true });
        hasImages = true;
      }
    }

    if (!hasImages) {
      alert("Aún no hay imágenes procesadas para descargar.");
      return;
    }

    // 2. Generate and Save
    const content = await zip.generateAsync({ type: "blob" });
    saveAs(content, `imagenes_editoriales_${new Date().getTime()}.zip`);
  };

  const handleTranslate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url || loading) return;

    setLoading(true);
    setError(null);
    setStatus("fetching");
    setArticle(null);
    setTranslatedContent(null);
    setVisualTasks([]);

    try {
      // 1. Fetch article content from backend
      const fetchResponse = await fetch("/api/fetch-article", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });

      if (!fetchResponse.ok) {
        throw new Error("Could not fetch article content. Please check the URL.");
      }

      const articleData: ArticleData = await fetchResponse.json();
      setArticle(articleData);

      // 2. Editorial Agent Translation
      setStatus("translating");
      const translation = await editorialAgentTranslate(articleData.content, sourceLang, targetLang);
      setTranslatedContent(translation || "Translation failed.");

      // 3. Coordination: Extract images and delegate Visual Tasks
      setStatus("visual_processing");
      
      const imageRegex = /!\[.*?\]\((.*?)\)/g;
      const matches = Array.from(articleData.content.matchAll(imageRegex));
      
      const tasks: VisualTask[] = matches.map((match, index) => ({
        id: index + 1,
        originalUrl: match[1],
        status: "pending",
        result: null
      }));

      setVisualTasks(tasks);

      // Process each task sequentially
      for (const task of tasks) {
        setVisualTasks(prev => prev.map(t => t.id === task.id ? { ...t, status: "processing" } : t));
        
        // A. Get metadata from Visual Agent
        const metadata = await visualAgentProcess(task.originalUrl, targetLang);
        
        // B. Call render engine if layers found
        let dataUrl = null;
        if (metadata.layers && metadata.layers.length > 0) {
          try {
            const renderRes = await fetch("/api/render-image", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ 
                imageUrl: task.originalUrl, 
                layers: metadata.layers 
              }),
            });
            if (renderRes.ok) {
              const renderData = await renderRes.json();
              dataUrl = renderData.dataUrl;
            }
          } catch (renderErr) {
            console.error("Rendering failed for task", task.id, renderErr);
          }
        }
        
        setVisualTasks(prev => prev.map(t => t.id === task.id ? { ...t, status: "done", result: { metadata, dataUrl } } : t));
      }

      setStatus("done");
    } catch (err: any) {
      setError(err.message || "An unexpected error occurred.");
      setStatus("idle");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-brand-bg text-brand-text font-sans pb-20">
      {/* Quota Error Modal/Notice */}
      <AnimatePresence>
        {error && (
          <motion.div 
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="fixed top-20 left-1/2 -translate-x-1/2 z-[60] w-full max-w-2xl px-4"
          >
            <div className={`p-6 rounded-2xl shadow-2xl border flex flex-col gap-4 ${
              error.includes("QUOTA_ERROR") 
                ? "bg-amber-50 border-amber-200 text-amber-900" 
                : "bg-red-50 border-red-200 text-red-900"
            }`}>
              <div className="flex items-start gap-4">
                <div className={`p-2 rounded-full ${
                  error.includes("QUOTA_ERROR") ? "bg-amber-100 text-amber-600" : "bg-red-100 text-red-600"
                }`}>
                  <AlertCircle size={24} />
                </div>
                <div className="flex-1">
                  <h3 className="font-bold text-lg">
                    {error.includes("QUOTA_ERROR") ? "Límite de API Alcanzado" : "Error de Operación"}
                  </h3>
                  <p className="text-sm opacity-90 mt-1 leading-relaxed">
                    {error.replace("QUOTA_ERROR: ", "")}
                  </p>
                </div>
                <button 
                  onClick={() => setError(null)}
                  className="text-current opacity-50 hover:opacity-100 transition-opacity"
                >
                  <Check size={20} />
                </button>
              </div>
              
              {error.includes("QUOTA_ERROR") && (
                <div className="flex gap-3 mt-2">
                  <a 
                    href="https://ai.studio/spend" 
                    target="_blank" 
                    rel="noreferrer"
                    className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-amber-600 text-white rounded-lg text-sm font-bold hover:bg-amber-700 transition-all shadow-md"
                  >
                    Gestionar gasto en AI Studio
                    <ExternalLink size={14} />
                  </a>
                  <a 
                    href="https://ai.google.dev/gemini-api/docs/billing" 
                    target="_blank" 
                    rel="noreferrer"
                    className="flex items-center justify-center gap-2 px-4 py-2.5 bg-white border border-amber-200 text-amber-700 rounded-lg text-sm font-bold hover:bg-amber-100 transition-all"
                  >
                    Documentación
                  </a>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Header */}
      <header className="h-16 border-b border-brand-border bg-brand-surface flex items-center justify-between px-10 sticky top-0 z-50">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 bg-brand-accent rounded-md flex items-center justify-center">
            <Languages size={14} className="text-white" />
          </div>
          <span className="font-bold text-lg tracking-tight">Lexis Multi-Agent</span>
        </div>
        <div className="flex items-center gap-6 text-sm text-brand-text-muted">
          <div className="flex items-center gap-1.5 px-3 py-1 bg-green-50 text-green-700 rounded-full border border-green-100 font-medium">
            <Check size={14} />
            <span>Multi-Agent Mode Active</span>
          </div>
          <div className="w-8 h-8 rounded-full bg-slate-200" />
        </div>
      </header>

      <main className="max-w-6xl mx-auto p-10 flex flex-col gap-8">
        {/* Input Section */}
        <section className="bg-brand-surface border border-brand-border rounded-2xl p-8 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
          <form onSubmit={handleTranslate} className="flex flex-col gap-6">
            <div className="flex gap-3">
              <div className="flex-1 relative group">
                <div className="absolute inset-y-0 left-4 flex items-center pointer-events-none text-brand-text-muted/50">
                  <Globe size={18} />
                </div>
                <input
                  type="url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="Pega el link del artículo aquí..."
                  required
                  className="w-full h-12 bg-brand-bg border border-brand-border rounded-lg pl-12 pr-4 text-sm focus:outline-none focus:ring-2 focus:ring-brand-accent/20 focus:border-brand-accent transition-all"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="h-12 px-6 bg-brand-text text-white rounded-lg font-bold text-sm hover:bg-[#333] transition-all disabled:opacity-50 flex items-center gap-2"
              >
                {loading ? <Loader2 size={16} className="animate-spin" /> : "Iniciar Proceso Editorial"}
              </button>
            </div>

            <div className="flex items-center gap-6 border-t border-brand-border pt-6">
              <div className="flex items-center gap-3 text-xs text-brand-text-muted">
                <span>Lenguaje Fuente:</span>
                <select 
                  value={sourceLang} 
                  onChange={(e) => setSourceLang(e.target.value)}
                  className="bg-brand-accent-light text-brand-accent px-3 py-1.5 rounded-full font-bold cursor-pointer hover:brightness-95 transition-all outline-none"
                >
                  {LANGUAGES.map(l => <option key={l.code} value={l.name}>{l.label}</option>)}
                </select>
              </div>

              <button 
                type="button"
                onClick={swapLanguages}
                className="text-brand-border hover:text-brand-accent transition-colors"
              >
                <div className="rotate-0 group-hover:rotate-180 transition-transform">
                  <ArrowRight size={14} />
                </div>
              </button>

              <div className="flex items-center gap-3 text-xs text-brand-text-muted">
                <span>Lenguaje Destino:</span>
                <select 
                  value={targetLang} 
                  onChange={(e) => setTargetLang(e.target.value)}
                  className="bg-brand-accent-light text-brand-accent px-3 py-1.5 rounded-full font-bold cursor-pointer hover:brightness-95 transition-all outline-none"
                >
                  {LANGUAGES.map(l => <option key={l.code} value={l.name}>{l.label}</option>)}
                </select>
              </div>
            </div>
          </form>
        </section>


        {/* Results Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 min-h-[400px]">
          {/* Column Source */}
          <div className="bg-brand-surface border border-brand-border rounded-2xl flex flex-col overflow-hidden">
            <div className="h-12 bg-brand-bg border-b border-brand-border px-6 flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-brand-text-muted">Original ({sourceLang})</span>
              {article && (
                <a href={url} target="_blank" rel="noreferrer" className="text-[10px] text-brand-accent hover:underline flex items-center gap-1">
                  Ver fuente <ExternalLink size={10} />
                </a>
              )}
            </div>
            <div className="p-6 overflow-y-auto flex-1">
              {!article && !loading && (
                <div className="h-full flex flex-col items-center justify-center text-center opacity-50 grayscale gap-3">
                  <Globe size={40} strokeWidth={1} />
                  <p className="text-sm">Pega un link para iniciar</p>
                </div>
              )}
              {article && (
                <div className="prose prose-sm max-w-none prose-zinc">
                  <h1 className="text-xl font-bold mb-4">{article.title}</h1>
                  <ReactMarkdown>{article.content}</ReactMarkdown>
                </div>
              )}
            </div>
          </div>

          {/* Column Result - Multi-Agent Output */}
          <div className="bg-brand-surface border border-brand-border rounded-2xl flex flex-col overflow-hidden">
            <div className="h-12 bg-brand-bg border-b border-brand-border px-6 flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-brand-text-muted">Output Editorial ({targetLang})</span>
              <div className="flex items-center gap-2">
                {translatedContent && (
                  <div className="flex items-center gap-2">
                    <button 
                      onClick={copyToClipboard}
                      className="p-1.5 hover:bg-brand-accent-light rounded-md text-brand-text-muted hover:text-brand-accent transition-all flex items-center gap-1 text-[10px] font-bold uppercase"
                    >
                      {copied ? <CheckCircle2 size={12} className="text-green-500" /> : <Copy size={12} />}
                      {copied ? "Copiado" : "Copiar"}
                    </button>
                    <button 
                      onClick={handleDownloadMd}
                      className="p-1.5 hover:bg-brand-accent-light rounded-md text-brand-text-muted hover:text-brand-accent transition-all flex items-center gap-1 text-[10px] font-bold uppercase"
                    >
                      <Download size={12} />
                      Bajar MD
                    </button>
                  </div>
                )}
                {visualTasks.some(t => t.status === "done") && (
                  <button 
                    onClick={handleDownloadZip}
                    className="h-8 px-4 bg-brand-accent text-white rounded-lg flex items-center gap-2 text-[10px] font-bold uppercase hover:bg-brand-accent/90 transition-all ml-2"
                  >
                    <FileArchive size={14} />
                    Bajar Imágenes (ZIP)
                  </button>
                )}
              </div>
            </div>
            <div className="p-0 overflow-y-auto flex-1 h-full">
              {(!translatedContent && (status === "fetching" || status === "translating" || status === "visual_processing")) ? (
                <div className="h-full flex flex-col items-center justify-center text-center p-10 gap-6">
                  <div className="flex gap-4">
                    <Loader2 size={32} className="animate-spin text-brand-accent" />
                  </div>
                  <div className="space-y-2">
                    <p className="text-sm font-bold uppercase tracking-widest text-brand-accent">
                      {status === "fetching" && "Extrayendo contenido..."}
                      {status === "translating" && "Agente Editorial: Traduciendo Texto..."}
                      {status === "visual_processing" && "Agente Visual: Procesando Activos..."}
                    </p>
                    <p className="text-xs text-brand-text-muted">Por favor, espera a que los agentes terminen la coordinación.</p>
                  </div>
                </div>
              ) : translatedContent ? (
                <div className="flex flex-col h-full">
                  <div className="p-6 bg-brand-accent-light/10 prose prose-sm max-w-none prose-zinc flex-1">
                    <ReactMarkdown>{translatedContent}</ReactMarkdown>
                  </div>
                  {/* Visual Tasks Results Section */}
                  {visualTasks.length > 0 && (
                    <div className="border-t border-brand-border bg-white p-6">
                      <div className="flex items-center justify-between mb-4">
                        <h4 className="text-[10px] font-bold uppercase tracking-widest text-brand-text-muted flex items-center gap-2">
                          <ImageIcon size={14} /> Activos Visuales ({visualTasks.filter(t => t.status === "done").length}/{visualTasks.length})
                        </h4>
                        {status === "visual_processing" && (
                          <div className="flex items-center gap-2 text-[10px] text-brand-accent font-bold animate-pulse">
                            <Loader2 size={10} className="animate-spin" />
                            RECONSTRUYENDO...
                          </div>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-4">
                        {visualTasks.map((task) => (
                          <div 
                            key={task.id} 
                            onClick={() => task.result?.dataUrl && setSelectedImage(task.result.dataUrl)}
                            className={`p-2 border border-brand-border rounded-xl bg-brand-bg flex flex-col gap-2 overflow-hidden shadow-sm transition-all duration-500 ${task.result?.dataUrl ? "cursor-zoom-in hover:shadow-md hover:border-brand-accent/30" : ""}`}
                          >
                            <div className="flex items-center justify-between px-1">
                              <span className="text-[10px] font-bold font-mono text-brand-text-muted">IMG_{task.id}</span>
                              <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold uppercase ${task.status === "done" ? "bg-green-100 text-green-700" : task.status === "processing" ? "bg-brand-accent-light text-brand-accent animate-pulse" : "bg-slate-100 text-slate-400"}`}>
                                {task.status === "done" ? "Ready" : task.status === "processing" ? "Editing..." : "Waiting"}
                              </span>
                            </div>
                            <div className="aspect-video bg-slate-100 rounded-lg overflow-hidden relative border border-brand-border/50">
                              {task.status === "done" && task.result?.dataUrl ? (
                                <img src={task.result.dataUrl} alt={`Procesada ${task.id}`} className="w-full h-full object-contain" />
                              ) : (
                                <div className="absolute inset-0 flex items-center justify-center bg-slate-50/50">
                                  {task.status === "processing" ? (
                                    <Loader2 size={20} className="animate-spin text-brand-accent" />
                                  ) : (
                                    <ImageIcon size={20} className="text-slate-200" />
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="h-full flex flex-col items-center justify-center text-center opacity-50 grayscale gap-3 p-10">
                  <Languages size={40} strokeWidth={1} />
                  <p className="text-sm">Inicia el proceso para ver los resultados de los agentes</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>

      {/* Image Expansion Modal */}
      <AnimatePresence>
        {selectedImage && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setSelectedImage(null)}
            className="fixed inset-0 z-[100] bg-brand-text/90 backdrop-blur-sm flex items-center justify-center p-4 cursor-zoom-out"
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="relative max-w-5xl w-full h-full flex items-center justify-center"
              onClick={(e) => e.stopPropagation()}
            >
              <img 
                src={selectedImage} 
                alt="Imagen expandida" 
                className="max-w-full max-h-full object-contain rounded-lg shadow-2xl"
              />
              <button 
                onClick={() => setSelectedImage(null)}
                className="absolute top-4 right-4 w-10 h-10 bg-white/20 hover:bg-white/40 backdrop-blur text-white rounded-full flex items-center justify-center transition-all"
              >
                <AlertCircle className="rotate-45" size={24} />
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

