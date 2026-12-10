import { createLocalEmbedder } from "./embeddings.js";

// Run once while the Docker image is built. It downloads the embedding model
// into the image, so a container can start and process documents without
// reaching the model host.
await createLocalEmbedder().embedQuery("warm up");
console.log("embedding model is cached");
