const { QdrantClient } = require('@qdrant/js-client-rest');
const { VECTOR_SIZE } = require('./faceEmbeddingService');

const QDRANT_URL = process.env.QDRANT_URL || 'http://qdrant:6333';
const PERSONS_COLLECTION = process.env.PERSONS_VECTOR_COLLECTION || 'persons';

const client = new QdrantClient({ url: QDRANT_URL });

let ready = false;

async function ensureCollection() {
  if (ready) return;

  try {
    const collections = await client.getCollections();
    const exists = collections.collections?.some((c) => c.name === PERSONS_COLLECTION);

    if (!exists) {
      await client.createCollection(PERSONS_COLLECTION, {
        vectors: {
          size: VECTOR_SIZE,
          distance: 'Cosine',
        },
      });
      console.log(`[PersonVectorStore] Created collection: ${PERSONS_COLLECTION}`);
    }

    ready = true;
  } catch (err) {
    console.error(`[PersonVectorStore] Failed to ensure collection: ${err.message}`);
    throw err;
  }
}

/**
 * Upsert person embedding
 * @param {number} personId - person.id
 * @param {array} vector - normalized embedding vector
 * @param {object} payload - metadata { name, employee_id, department }
 */
async function upsertPersonVector({ personId, vector, payload }) {
  if (!vector?.length || !personId) return;

  try {
    await ensureCollection();

    await client.upsert(PERSONS_COLLECTION, {
      wait: true,
      points: [
        {
          id: Number(personId),
          vector,
          payload,
        },
      ],
    });
    console.log(`[PersonVectorStore] Upserted person ${personId} into Qdrant`);
  } catch (err) {
    console.error(`[PersonVectorStore] Failed to upsert person ${personId}: ${err.message}`);
  }
}

/**
 * Search for similar persons
 * @param {array} vector - query embedding vector
 * @param {object} options - { topK=10, minScore=0.5 }
 * @returns {array} search results
 */
async function searchSimilarPersons(vector, { topK = 10, minScore = 0.5 } = {}) {
  if (!vector?.length) return [];

  try {
    await ensureCollection();

    const result = await client.search(PERSONS_COLLECTION, {
      vector,
      with_payload: true,
      limit: Math.min(Math.max(parseInt(topK, 10) || 10, 1), 100),
      score_threshold: Number.isFinite(minScore) ? minScore : 0.5,
    });

    return result;
  } catch (err) {
    console.error(`[PersonVectorStore] Search failed: ${err.message}`);
    return [];
  }
}

/**
 * Delete person embedding from Qdrant
 * @param {number} personId
 */
async function deletePersonVector(personId) {
  if (!personId) return;

  try {
    await ensureCollection();

    await client.delete(PERSONS_COLLECTION, {
      points: [Number(personId)],
    });
    console.log(`[PersonVectorStore] Deleted person ${personId} from Qdrant`);
  } catch (err) {
    console.warn(`[PersonVectorStore] Failed to delete person ${personId}: ${err.message}`);
  }
}

module.exports = {
  ensureCollection,
  upsertPersonVector,
  searchSimilarPersons,
  deletePersonVector,
};
