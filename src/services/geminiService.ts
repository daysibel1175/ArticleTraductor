import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

/**
 * Editorial Agent: Responsible for translating text and managing visual task delegation.
 */
export async function editorialAgentTranslate(content: string, sourceLanguage: string, targetLanguage: string) {
  try {
    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: [
        {
          role: "user",
          parts: [
            {
              text: `ROL: Agente Editorial (Especialista en Traducción y Coordinación).
      
      OBJETIVO: Traducir el artículo manteniendo la prioridad en el contenido textual y delegando la parte visual.
      
      TAREA:
      1. Traduce el siguiente contenido de ${sourceLanguage} a ${targetLanguage}.
      2. Identifica los activos visuales (imágenes editoriales). IGNORA banners y propaganda.
      3. Por cada imagen encontrada, DELEGACIÓN AUTOMÁTICA: Crea un marcador en el texto estrictamente con el formato: [Aquí debe ir la imagen X] (donde X es el número correlativo de imagen).
      4. Tu prioridad absoluta es el flujo y calidad del texto traducido.
      
      REGLAS:
      - Mantén el formato Markdown.
      - Preserva enlaces originales.
      - Adaptación técnica editorial de alta calidad.
      - NO traduzcas nombres de marca.
      - Solo traduce entre Portugués y Español.
      
      CONTENIDO A TRADUCIR:
      ${content}`
            }
          ]
        }
      ],
      config: {
        systemInstruction: "Eres un Agente Editorial experto. Tu prioridad es la traducción del texto y la coordinación multi-agente insertando los marcadores [Aquí debe ir la imagen X] en lugar de procesar las imágenes tú mismo.",
      },
    });

    return response.text || "";
  } catch (error: any) {
    console.error("Editorial translation error:", error);
    const errorMessage = error.message || String(error);
    
    // Check for quota exceeded / spending cap error
    if (errorMessage.includes("RESOURCE_EXHAUSTED") || errorMessage.includes("429")) {
      let customMessage = "Se ha alcanzado el límite de cuota o presupuesto de la API de Gemini.";
      if (errorMessage.includes("monthly spending cap")) {
        customMessage = "Has superado el límite de gasto mensual de tu proyecto en AI Studio. Por favor, revisa tu configuración de facturación.";
      }
      throw new Error(`QUOTA_ERROR: ${customMessage}`);
    }
    
    throw error;
  }
}

/**
 * Visual Agent: Coordinate Generator for Canvas Rendering.
 */
export async function visualAgentProcess(imageUrl: string, targetLanguage: string) {
  try {
    const proxyUrl = `/api/proxy-image?url=${encodeURIComponent(imageUrl)}`;
    const responseImg = await fetch(proxyUrl);
    if (!responseImg.ok) throw new Error("Could not proxy image");
    const { data, contentType } = await responseImg.json();

    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: [
        {
          role: "user",
          parts: [
            {
              inlineData: {
                data: data,
                mimeType: contentType || "image/jpeg"
              }
            },
            {
              text: `ROL: Ingeniero de Visión Artificial Senior. Especialista en "Clonación de Textura y Tono Localizado".
      
      MISION: Traducir texto ES/PT. La intervención debe ser invisible incluso bajo zoom.
      
      DIRECTIVAS DE RECONSTRUCCIÓN QUIRÚRGICA:
      1. Muestreo Micro-Local (PROHIBIDO FONDOS GENERALES): 
         - Extrae el color de fondo (backgroundColor) analizando los píxeles en un radio de 5px alrededor de cada bloque de texto.
         - Si el fondo varía aunque sea mínimamente de arriba a abajo, el uso de "gradientColors" es OBLIGATORIO para evitar el efecto "parche cuadrado".
      2. Invariante de Ruido: Si el fondo tiene ruido digital o grano (común en capturas de terminal), el color detectado debe ser el promedio que mejor mimetice ese grano.
      3. Filtro de Idioma: Ignora cualquier texto que no sea Español o Portugués.
      
      SISTEMA DE COORDENADAS:
      - Normalizadas [0-1000].
      - "normalizedBox": [ymin, xmin, ymax, xmax].
      - "baselineY": Línea base exacta.
      
      FORMATO DE SALIDA:
      {
        "layers": [
          {
            "normalizedBox": [ymin, xmin, ymax, xmax],
            "translatedText": "...",
            "baselineY": y,
            "styles": {
              "color": "#HEX_TEXTO",
              "fontSizeFactor": 0.0XX,
              "fontFamily": "Monospace|Sans-Serif",
              "backgroundColor": "#HEX_MICRO_LOCAL",
              "hasGradient": boolean,
              "gradientColors": ["#TOP_LOCAL", "#BOTTOM_LOCAL"],
              "paddingFactor": 1.10
            }
          }
        ]
      }`
            }
          ]
        }
      ],
      config: {
        systemInstruction: "Eres el Ingeniero de Reconstrucción Visual. Tu misión es la invisibilidad editorial. Proporcionas metadatos JSON para que el texto traducido parezca nativo, aplicando inpainting conceptual y tipografía exacta.",
      },
    });

    const text = response.text || "";
    const cleanJson = text.replace(/```json|```/g, "").trim();
    return JSON.parse(cleanJson);
  } catch (error: any) {
    console.error("Visual processing error:", error);
    const errorMessage = error.message || String(error);
    
    if (errorMessage.includes("RESOURCE_EXHAUSTED") || errorMessage.includes("429")) {
      return { 
        error: "QUOTA_ERROR", 
        message: "Límite de cuota excedido. No se pudieron procesar las imágenes.",
        layers: [] 
      };
    }
    
    return { error: error instanceof Error ? error.message : String(error), layers: [] };
  }
}
