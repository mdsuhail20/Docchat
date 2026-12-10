import { pipeline } from "@huggingface/transformers";

/** Number of dimensions in every embedding. Must match the vector column in the chunks table. */
export const EMBEDDING_DIMENSIONS = 384;

export interface Embedder {
  /** Embeds document passages for storage. */
  embedPassages(texts: string[]): Promise<number[][]>;
  /** Embeds a search query. */
  embedQuery(text: string): Promise<number[]>;
}

const MODEL = "Xenova/bge-small-en-v1.5";
// The instruction this model was trained with for search queries.
const QUERY_PREFIX = "Represent this sentence for searching relevant passages: ";
const BATCH = 16;

/**
 * Embeddings computed inside this process with an open-source model.
 * Document text is never sent to another company to be embedded. The model
 * files are downloaded once, on first use, and cached on disk.
 */
export function createLocalEmbedder(): Embedder {
  let loading: ReturnType<typeof load> | null = null;

  function load() {
    return pipeline("feature-extraction", MODEL, { dtype: "q8" });
  }

  async function embed(texts: string[]): Promise<number[][]> {
    loading ??= load();
    const extractor = await loading;
    const vectors: number[][] = [];
    for (let start = 0; start < texts.length; start += BATCH) {
      const output = await extractor(texts.slice(start, start + BATCH), {
        pooling: "cls",
        normalize: true,
      });
      vectors.push(...(output.tolist() as number[][]));
    }
    return vectors;
  }

  return {
    embedPassages: embed,
    embedQuery: async (text) => {
      const [vector] = await embed([QUERY_PREFIX + text]);
      if (!vector) throw new Error("embedding model returned nothing");
      return vector;
    },
  };
}

/** Formats a vector the way pgvector expects it as a query parameter. */
export function toVectorLiteral(vector: number[]): string {
  return `[${vector.join(",")}]`;
}
