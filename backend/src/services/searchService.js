/**
 * Search Service
 * Handles hybrid search: vector similarity + structured filters + text matching
 */

const axios = require('axios');
const { QdrantClient } = require('@qdrant/js-client-rest');
const { Op } = require('sequelize');
const logger = require('../utils/logger');

// Initialize Qdrant client
const qdrantClient = new QdrantClient({
  url: process.env.QDRANT_URL || 'http://qdrant:6333'
});

const QDRANT_COLLECTION = 'detection_search';
const EMBEDDING_SERVICE_URL = process.env.EMBEDDING_SERVICE_URL || 'http://embedding:5000';

/**
 * Parse natural language query and extract intent
 * Returns filters for structured search
 * @param {string} query - Natural language query (e.g., "person wearing white shirt")
 * @returns {Promise<{text: string, object_type: string, attributes: object}>}
 */
async function parseQuery(query) {
  try {
    const q = query.toLowerCase();

    // English + Thai object type keywords
    const objectTypeKeywords = [
      // Human
      ['person', 'human'], ['people', 'human'], ['man', 'human'], ['woman', 'human'],
      ['human', 'human'], ['pedestrian', 'human'],
      ['คน', 'human'], ['บุคคล', 'human'], ['ผู้ชาย', 'human'], ['ผู้หญิง', 'human'],
      ['คนเดิน', 'human'], ['ผู้คน', 'human'], ['ชาย', 'human'], ['หญิง', 'human'],
      ['เด็ก', 'human'],
      // Vehicle
      ['vehicle', 'vehicle'], ['car', 'vehicle'], ['truck', 'vehicle'],
      ['motorcycle', 'vehicle'], ['bus', 'vehicle'], ['bike', 'vehicle'],
      ['รถ', 'vehicle'], ['ยานพาหนะ', 'vehicle'], ['รถยนต์', 'vehicle'],
      ['รถมอเตอร์ไซค์', 'vehicle'], ['มอเตอร์ไซค์', 'vehicle'], ['รถบรรทุก', 'vehicle'],
      ['รถโดยสาร', 'vehicle'],
      // Animal
      ['animal', 'animal'], ['dog', 'animal'], ['cat', 'animal'],
      ['สัตว์', 'animal'], ['หมา', 'animal'], ['แมว', 'animal'], ['สุนัข', 'animal'],
      // LPR
      ['plate', 'lpr'], ['license', 'lpr'],
      ['ป้าย', 'lpr'], ['ทะเบียน', 'lpr'], ['ป้ายทะเบียน', 'lpr']
    ];

    let detectedType = null;
    for (const [keyword, type] of objectTypeKeywords) {
      if (q.includes(keyword)) {
        detectedType = type;
        break;
      }
    }

    // English + Thai color keywords (map Thai → English for caption search)
    const colorMap = [
      ['white', 'white'],   ['ขาว', 'white'],   ['สีขาว', 'white'],
      ['black', 'black'],   ['ดำ', 'black'],    ['สีดำ', 'black'],
      ['red', 'red'],       ['แดง', 'red'],     ['สีแดง', 'red'],
      ['blue', 'blue'],     ['น้ำเงิน', 'blue'], ['สีน้ำเงิน', 'blue'],
      ['ฟ้า', 'blue'],      ['สีฟ้า', 'blue'],
      ['green', 'green'],   ['เขียว', 'green'],  ['สีเขียว', 'green'],
      ['yellow', 'yellow'], ['เหลือง', 'yellow'], ['สีเหลือง', 'yellow'],
      ['silver', 'silver'], ['เงิน', 'silver'],  ['สีเงิน', 'silver'],
      ['gray', 'gray'],     ['เทา', 'gray'],     ['สีเทา', 'gray'],
      ['gold', 'gold'],     ['ทอง', 'gold'],     ['สีทอง', 'gold'],
      ['orange', 'orange'], ['ส้ม', 'orange'],   ['สีส้ม', 'orange'],
      ['pink', 'pink'],     ['ชมพู', 'pink'],    ['สีชมพู', 'pink'],
      ['purple', 'purple'], ['ม่วง', 'purple'],  ['สีม่วง', 'purple'],
      ['brown', 'brown'],   ['น้ำตาล', 'brown'], ['สีน้ำตาล', 'brown'],
    ];

    let detectedColor = null;
    let colorEnglish = null;
    for (const [keyword, english] of colorMap) {
      if (q.includes(keyword)) {
        detectedColor = keyword;
        colorEnglish = english;
        break;
      }
    }

    // Clothing/attribute keywords (Thai + English) → implies human
    const clothingMap = [
      ['เสื้อ', 'shirt'], ['กางเกง', 'pants'], ['กระโปรง', 'skirt'],
      ['แจ็กเก็ต', 'jacket'], ['เสื้อกั๊ก', 'vest'], ['หมวก', 'hat'],
      ['กระเป๋า', 'bag'], ['กระเป๋าเป้', 'backpack'],
      ['shirt', 'shirt'], ['pants', 'pants'], ['jacket', 'jacket'],
      ['hat', 'hat'], ['bag', 'bag'], ['backpack', 'backpack'],
      ['wearing', 'wearing'], ['dressed', 'dressed']
    ];
    let detectedClothing = null;
    for (const [keyword, english] of clothingMap) {
      if (q.includes(keyword)) {
        detectedClothing = english;
        break;
      }
    }

    // If clothing detected but no object_type yet → infer human
    if (detectedClothing && !detectedType) {
      detectedType = 'human';
    }

    return {
      text: query,
      object_type: detectedType,
      attributes: {
        color: colorEnglish,
        color_original: detectedColor,
        clothing: detectedClothing,
        query_lower: q
      }
    };
  } catch (error) {
    logger.error('Query parsing failed:', error.message);
    return { text: query, object_type: null, attributes: {} };
  }
}

/**
 * Generate query embedding for semantic search
 * @param {string} query - Search query
 * @returns {Promise<number[]>}
 */
async function getQueryEmbedding(query) {
  try {
    const response = await axios.post(`${EMBEDDING_SERVICE_URL}/embed`, {
      text: query
    }, {
      timeout: 10000,
      headers: { 'Content-Type': 'application/json' }
    });

    return response.data.embedding || null;
  } catch (error) {
    logger.error('Query embedding failed:', error.message);
    return null;
  }
}

/**
 * Perform hybrid search in Qdrant
 * Combines vector similarity + payload filters
 * @param {number[]} embedding - Query embedding vector
 * @param {object} filters - Structured filters (camera_id, object_type, date range, etc.)
 * @param {number} topK - Number of results to return (default 50)
 * @returns {Promise<array>}
 */
async function vectorSearch(embedding, filters = {}, topK = 50) {
  try {
    if (!embedding) {
      logger.warn('No embedding provided for vector search');
      return [];
    }

    // Build Qdrant filter
    const must = [];

    if (filters.object_type) {
      must.push({
        key: 'event_type',
        match: { value: filters.object_type }
      });
    }

    if (filters.camera_id) {
      must.push({
        key: 'camera_id',
        match: { value: filters.camera_id }
      });
    }

    if (filters.color) {
      must.push({
        key: 'tags.color',
        match: { value: filters.color }
      });
    }

    if (filters.from_date || filters.to_date) {
      const range = {};
      if (filters.from_date) range.gte = new Date(filters.from_date).toISOString();
      if (filters.to_date) range.lte = new Date(filters.to_date).toISOString();
      
      must.push({
        key: 'captured_at',
        range
      });
    }

    const searchFilter = must.length > 0 ? { must } : undefined;

    const results = await qdrantClient.search(QDRANT_COLLECTION, {
      vector: embedding,
      filter: searchFilter,
      limit: topK,
      with_payload: true,
      with_vectors: false
    });

    return results;
  } catch (error) {
    logger.error('Vector search failed:', error.message);
    return [];
  }
}

/**
 * Perform text search on captions
 * @param {object} models - Sequelize models
 * @param {string} query - Search text
 * @param {object} filters - Additional filters
 * @param {number} limit - Max results
 * @returns {Promise<array>}
 */
async function textSearch(models, query, filters = {}, limit = 50) {
  try {
    const whereClause = {};
    let strictAttributeSearch = false;
    let hasAttributeHints = false;

    if (filters.camera_id) {
      whereClause.camera_id = filters.camera_id;
    }

    if (filters.object_type) {
      whereClause.object_type = filters.object_type;
    }

    if (filters.from_date || filters.to_date) {
      whereClause.captured_at = {};
      if (filters.from_date) whereClause.captured_at[Op.gte] = new Date(filters.from_date);
      if (filters.to_date) whereClause.captured_at[Op.lte] = new Date(filters.to_date);
    }

    // If object_type already filters the result set, skip OR text conditions
    // (captions may be NULL - not yet indexed). Just return records of that type.
    // Only apply text OR filter when there is NO object_type (pure keyword search).
    let finalWhere = { ...whereClause };

    if (!filters.object_type) {
      // No type filter → must match caption or label text
      const orConditions = [
        { search_caption: { [Op.like]: `%${query}%` } },
        { display_label:  { [Op.like]: `%${query}%` } },
      ];
      if (filters.color_english) {
        orConditions.push({ search_caption: { [Op.like]: `%${filters.color_english}%` } });
      }
      finalWhere[Op.or] = orConditions;

    } else if (filters.color_english || filters.clothing) {
      // object_type is known AND attribute filters present → strict AND match
      strictAttributeSearch = true;
      hasAttributeHints = true;
      const andConditions = [];

      if (filters.color_english) {
        const colorVariants =
          filters.color_english === 'white'
            ? ['white', 'silver', 'gray']
            : [filters.color_english];

        andConditions.push({
          [Op.or]: [
            ...colorVariants.map((c) => ({ search_caption: { [Op.like]: `%${c}%` } })),
            ...(filters.color_original
              ? [{ search_caption: { [Op.like]: `%${filters.color_original}%` } }]
              : []),
          ],
        });
      }

      if (filters.clothing) {
        // clothing keyword is embedded in the caption (e.g. "shirt", "pants")
        andConditions.push({ search_caption: { [Op.like]: `%${filters.clothing}%` } });
      }

      if (andConditions.length > 0) {
        finalWhere[Op.and] = andConditions;
      }
    }
    // else: only object_type in WHERE → returns ALL records of that type (e.g. "บุคคล")

    let results = await models.DetectionEvent.findAll({
      where: finalWhere,
      limit,
      include: [
        { model: models.Camera, as: 'camera', attributes: ['id', 'name'] },
        { model: models.Person, as: 'person', attributes: ['id', 'name', 'employee_id', 'department'] },
      ],
      order: [['captured_at', 'DESC']],
    });

    // ── Fallback for unindexed records ────────────────────────────────────────
    // If strict attribute search found 0 results AND there are still unindexed
    // records (search_caption IS NULL), fall back to object_type-only so the
    // user can see *something* while indexing completes.
    // Once all records are indexed this path will rarely be taken.
    if (strictAttributeSearch && results.length === 0 && filters.object_type) {
      // Stage 2 (relaxed): match any attribute hint in caption instead of all hints.
      if (hasAttributeHints) {
        const relaxedOr = [];

        if (filters.color_english) {
          const colorVariants =
            filters.color_english === 'white'
              ? ['white', 'silver', 'gray']
              : [filters.color_english];

          relaxedOr.push(...colorVariants.map((c) => ({ search_caption: { [Op.like]: `%${c}%` } })));
          if (filters.color_original) {
            relaxedOr.push({ search_caption: { [Op.like]: `%${filters.color_original}%` } });
          }
        }

        if (filters.clothing) {
          relaxedOr.push({ search_caption: { [Op.like]: `%${filters.clothing}%` } });
        }

        if (relaxedOr.length > 0) {
          results = await models.DetectionEvent.findAll({
            where: {
              ...whereClause,
              [Op.or]: relaxedOr,
            },
            limit,
            include: [
              { model: models.Camera, as: 'camera', attributes: ['id', 'name'] },
              { model: models.Person, as: 'person', attributes: ['id', 'name', 'employee_id', 'department'] },
            ],
            order: [['captured_at', 'DESC']],
          });
        }
      }

      // Stage 3 (broad fallback): object_type-only results.
      if (results.length === 0) {
        results = await models.DetectionEvent.findAll({
          where: whereClause,
          limit,
          include: [
            { model: models.Camera, as: 'camera', attributes: ['id', 'name'] },
            { model: models.Person, as: 'person', attributes: ['id', 'name', 'employee_id', 'department'] },
          ],
          order: [['captured_at', 'DESC']],
        });
      }
    }

    return results;
  } catch (error) {
    logger.error('Text search failed:', error.message);
    return [];
  }
}

/**
 * Perform hybrid search combining vector + text + filters
 * @param {object} models - Sequelize models
 * @param {string} query - User search query
 * @param {object} filters - Additional filters (camera_id, date range, etc.)
 * @returns {Promise<{results: array, query_info: object}>}
 */
async function hybridSearch(models, query, filters = {}) {
  try {
    const startTime = Date.now();

    // Parse query intent
    const queryInfo = await parseQuery(query);
    
    // Apply parsed filters
    const searchFilters = {
      ...filters,
      ...(queryInfo.object_type && { object_type: queryInfo.object_type }),
      ...(queryInfo.attributes.color && { color: queryInfo.attributes.color }),
      ...(queryInfo.attributes.color && { color_english: queryInfo.attributes.color }),
      ...(queryInfo.attributes.color_original && { color_original: queryInfo.attributes.color_original }),
      ...(queryInfo.attributes.clothing && { clothing: queryInfo.attributes.clothing })
    };

    // Get query embedding for vector search
    const embedding = await getQueryEmbedding(query);
    
    // Perform vector search
    let vectorResults = [];
    if (embedding) {
      vectorResults = await vectorSearch(embedding, searchFilters, 100);
    }

    // Perform text search as fallback
    const textResults = await textSearch(models, query, searchFilters, 50);

    // Combine and deduplicate results
    const combined = new Map();

    // Add vector results with scores
    vectorResults.forEach(result => {
      const detection = models.DetectionEvent.findByPk(result.id);
      if (!combined.has(result.id)) {
        combined.set(result.id, {
          id: result.id,
          vector_score: result.score || 0,
          text_score: 0,
          match_reasons: ['semantic match'],
          payload: result.payload
        });
      }
    });

    // Add text results with scores
    textResults.forEach(detection => {
      if (!combined.has(detection.id)) {
        combined.set(detection.id, {
          id: detection.id,
          vector_score: 0,
          text_score: 1.0,
          match_reasons: ['text match'],
          detection
        });
      } else {
        const existing = combined.get(detection.id);
        existing.text_score = 1.0;
        existing.match_reasons.push('text match');
        existing.detection = detection;
      }
    });

    // Sort by combined score and limit
    const results = Array.from(combined.values())
      .map(r => ({
        ...r,
        combined_score: (r.vector_score * 0.6 + r.text_score * 0.4)
      }))
      .sort((a, b) => b.combined_score - a.combined_score)
      .slice(0, 50);

    const tookMs = Date.now() - startTime;

    return {
      results,
      query_info: queryInfo,
      total: results.length,
      took_ms: tookMs
    };
  } catch (error) {
    logger.error('Hybrid search failed:', error.message);
    return { results: [], query_info: {}, total: 0, took_ms: 0, error: error.message };
  }
}

module.exports = {
  hybridSearch,
  vectorSearch,
  textSearch,
  parseQuery,
  getQueryEmbedding,
  qdrantClient,
  QDRANT_COLLECTION
};
