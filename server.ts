import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import * as cheerio from "cheerio";
import cors from "cors";
import { createCanvas, loadImage } from "canvas";

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(cors());
  app.use(express.json());

  // API route to fetch article content
  app.post("/api/fetch-article", async (req, res) => {
    try {
      const { url } = req.body;
      if (!url) {
        return res.status(400).json({ error: "URL is required" });
      }

      const response = await fetch(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36",
        },
      });

      if (!response.ok) {
        throw new Error(`Failed to fetch article: ${response.statusText}`);
      }

      const html = await response.text();
      const $ = cheerio.load(html);

      // --- Precise Selectors Extraction ---
      const articleRoot = "body > section.cosmos-container-color > section > article";
      
      const title = $(`${articleRoot} > div.cosmos-header > h1`).text().trim();
      const author = $(`${articleRoot} > div.cosmos-header > div.cosmos-header-info > div.cosmos-author`).text().trim();
      const headerImg = $(`${articleRoot} > div.cosmos-header > img`);
      const aboutAuthor = $(`${articleRoot} > div.cosmos-author-sobre > div`).text().trim();
      const mainContent = $(`${articleRoot} > main`);

      let contentMarkdown = "";

      // 1. Título
      if (title) contentMarkdown += `# ${title}\n\n`;

      // 2. Autor
      if (author) contentMarkdown += `**Autor:** ${author}\n\n`;

      // 3. Imagen de cabecera
      if (headerImg.length > 0) {
        let src = headerImg.attr("src");
        const alt = headerImg.attr("alt") || "Imagen principal";
        if (src) {
           if (src.startsWith("//")) src = "https:" + src;
           else if (src.startsWith("/")) src = new URL(url).origin + src;
           contentMarkdown += `![${alt}](${src})\n\n`;
        }
      }

      // 4. Sobre el autor
      if (aboutAuthor) contentMarkdown += `> **Sobre el autor:** ${aboutAuthor}\n\n---\n\n`;

      // 5. Cuerpo del artículo (Main)
      if (mainContent.length > 0) {
        // Remove ads/promos/tracking/social sharing containers inside main
        // Including the specific cosmos-banner-image requested by the user
        mainContent.find(`
          script, style, iframe, 
          .promo, .banner, .advertisement, 
          [class*='ad-'], [id*='ad-'], 
          .cosmos-banner-image, 
          .social-share, .recommended-articles, 
          [data-ga4-banner-name]
        `).remove();
        
        // Find main children excluding removed ones
        mainContent.find("p, h2, h3, h4, h5, h6, img, li, picture").each((_, el) => {
          const $el = $(el);
          
          // Case for Images (direct or inside picture)
          if (el.name === "img" || el.name === "picture") {
            let imgBtnSrc: string | undefined;
            let imgBtnAlt: string = "Imagen del artículo";

            const getImageSrc = (node: any) => {
              return $(node).attr("src") || 
                     $(node).attr("data-src") || 
                     $(node).attr("data-lazy-src") || 
                     $(node).attr("srcset")?.split(" ")[0];
            };

            if (el.name === "img") {
              imgBtnSrc = getImageSrc(el);
              imgBtnAlt = $el.attr("alt") || imgBtnAlt;
            } else {
              // For picture tags, try to get the best source or the fallback img
              const $img = $el.find("img");
              imgBtnSrc = getImageSrc($img[0]) || getImageSrc($el.find("source")[0]);
              imgBtnAlt = $img.attr("alt") || imgBtnAlt;
            }

            if (imgBtnSrc) {
              // Sanitize URL
              if (imgBtnSrc.startsWith("//")) imgBtnSrc = "https:" + imgBtnSrc;
              else if (imgBtnSrc.startsWith("/")) imgBtnSrc = new URL(url).origin + imgBtnSrc;
              
              // Only add if it's not a tiny icon or tracking pixel (simple heuristic)
              if (!imgBtnSrc.includes("tracking") && !imgBtnSrc.includes("pixel")) {
                contentMarkdown += `![${imgBtnAlt}](${imgBtnSrc})\n\n`;
              }
            }
          } else if (el.name.startsWith("h")) {
            contentMarkdown += `\n${"#".repeat(parseInt(el.name[1]))} ${$el.text().trim()}\n\n`;
          } else if (el.name === "li") {
            contentMarkdown += `* ${$el.text().trim()}\n`;
          } else {
            const pText = $el.text().trim();
            if (pText) contentMarkdown += `${pText}\n\n`;
          }
        });
      }

      if (!contentMarkdown.trim()) {
        throw new Error("No se encontró contenido en los selectores especificados.");
      }

      res.json({
        title: title || "Artículo sin título",
        content: contentMarkdown.trim(),
      });

    } catch (error: any) {
      console.error("Error fetching article:", error);
      res.status(500).json({ error: error.message || "Failed to fetch article" });
    }
  });

  // API route to proxy images for Gemini multimodal analysis
  app.get("/api/proxy-image", async (req, res) => {
    try {
      const { url } = req.query;
      if (!url) return res.status(400).json({ error: "URL is required" });

      const response = await fetch(url as string);
      if (!response.ok) throw new Error("Failed to fetch image");

      const buffer = await response.arrayBuffer();
      const contentType = response.headers.get("content-type") || "image/jpeg";
      const base64 = Buffer.from(buffer).toString("base64");

      res.json({ data: base64, contentType });
    } catch (error) {
      res.status(500).json({ error: "Failed to proxy image" });
    }
  });

  // API route to render translated text onto image using Canvas
  app.post("/api/render-image", async (req, res) => {
    try {
      const { imageUrl, layers } = req.body;
      if (!imageUrl || !layers) {
        return res.status(400).json({ error: "Missing imageUrl or layers" });
      }

      // 1. Load the original image
      const image = await loadImage(imageUrl);
      const canvas = createCanvas(image.width, image.height);
      const ctx = canvas.getContext("2d");

      // 2. Draw original image
      ctx.drawImage(image, 0, 0);

      // 3. Apply translations (layers)
      layers.forEach((layer: any) => {
        const styles = layer.styles;
        
        // Scale Normalized Coordinates [0-1000] to Pixels
        const [ymin, xmin, ymax, xmax] = layer.normalizedBox || [0, 0, 0, 0];
        
        const x = (xmin / 1000) * image.width;
        const y = (ymin / 1000) * image.height;
        const w = ((xmax - xmin) / 1000) * image.width;
        const h = ((ymax - ymin) / 1000) * image.height;
        
        const baselineY = typeof layer.baselineY === 'number' 
          ? (layer.baselineY / 1000) * image.height 
          : null;

        // Surgical Padding (default 10% larger box for cleaner edges)
        let padScale = styles.paddingFactor || 1.10;
        const expansion = padScale > 1 ? padScale - 1 : padScale;

        const extraW = w * expansion;
        const extraH = h * expansion;
        
        const patchX = x - (extraW / 2);
        const patchY = y - (extraH / 2);
        const patchW = w + extraW;
        const patchH = h + extraH;

        ctx.save();
        
        // Background Reconstruction (Inpainting simulation)
        // Apply edge blur if requested in visualTarget
        const vTarget = layer.visualTarget;
        if (vTarget && vTarget.edgeBlur) {
          const blurAmt = vTarget.edgeBlur === "high" ? 4 : vTarget.edgeBlur === "medium" ? 2 : 1;
          (ctx as any).filter = `blur(${blurAmt}px)`;
        }

        const bgColor = styles.backgroundColor || styles.bgColor || "#000000";
        if (styles.hasGradient && styles.gradientColors && styles.gradientColors.length >= 2) {
          const [top, bottom] = styles.gradientColors;
          const grad = ctx.createLinearGradient(patchX, patchY, patchX, patchY + patchH);
          grad.addColorStop(0, top || bgColor);
          grad.addColorStop(1, bottom || bgColor);
          ctx.fillStyle = grad;
        } else {
          ctx.fillStyle = bgColor;
        }
        
        ctx.globalAlpha = styles.opacity !== undefined ? styles.opacity : 1.0;
        ctx.fillRect(patchX, patchY, patchW, patchH);
        ctx.restore();

        // High-Precision Typography
        ctx.fillStyle = styles.color || "#FFFFFF";
        
        let fontFamily = "Arial, sans-serif";
        if (styles.fontFamily === "Monospace") fontFamily = "'Roboto Mono', 'Courier New', monospace";
        else if (styles.fontFamily === "Serif") fontFamily = "'Playfair Display', Georgia, serif";
        
        const fontWeight = styles.fontWeight || "normal";
        // Calculate font size in pixels based on ratio of image height or box height
        const fontSize = styles.fontSizeFactor 
          ? styles.fontSizeFactor * image.height 
          : (h * 0.9); // Fallback to 90% of box height
        
        ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
        
        // Baseline Alignment (Critical for professional look)
        if (typeof baselineY === 'number') {
          ctx.textBaseline = "alphabetic";
          ctx.fillText(layer.translatedText, x, baselineY);
        } else {
          // Fallback to vertical centering in original box height
          ctx.textBaseline = "middle";
          ctx.fillText(layer.translatedText, x, y + (h / 2));
        }
      });

      // 4. Return the processed image as Base64
      const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
      res.json({ dataUrl });
    } catch (error: any) {
      console.error("Rendering error:", error);
      res.status(500).json({ error: "Failed to render image" });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
