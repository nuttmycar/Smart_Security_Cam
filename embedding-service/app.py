"""
InsightFace Embedding Service
Provides face embedding extraction for persons and events
"""

import logging
import json
from flask import Flask, request, jsonify
from flask_cors import CORS
import numpy as np
from PIL import Image
import io
import base64
import insightface

logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - [%(levelname)s] - %(message)s'
)
logger = logging.getLogger(__name__)

app = Flask(__name__)
CORS(app)

# Load InsightFace model
ctx_id = -1  # -1 = CPU, 0+ = GPU ID
model_name = 'buffalo_l'

try:
    face_model = insightface.app.FaceAnalysis(name=model_name, providers=['CPUExecutionProvider'])
    face_model.prepare(ctx_id=ctx_id)
    logger.info(f"[Embedding] Loaded InsightFace model: {model_name}")
except Exception as e:
    logger.error(f"[Embedding] Failed to load model: {e}")
    face_model = None

def normalize_vector(vec):
    """L2 normalization"""
    norm = np.linalg.norm(vec)
    if norm == 0:
        return vec.tolist()
    return (vec / norm).tolist()

def extract_embedding(image_base64):
    """
    Extract face embedding from base64 image
    Returns: normalized embedding vector
    """
    try:
        # Remove data URL prefix if present
        if ',' in image_base64:
            image_base64 = image_base64.split(',')[1]
        
        # Decode base64 to image
        image_data = base64.b64decode(image_base64)
        image = Image.open(io.BytesIO(image_data)).convert('RGB')
        
        # Convert to numpy array
        img_array = np.array(image)
        
        # Detect faces and extract embedding
        faces = face_model.get(img_array)
        
        if not faces:
            logger.warning("[Embedding] No face detected in image")
            return None
        
        # Use the first (largest) face
        face = faces[0]
        embedding = face.embedding
        
        logger.info(f"[Embedding] Extracted embedding from image, embedding_size={len(embedding)}")
        return normalize_vector(embedding)
    
    except Exception as e:
        logger.error(f"[Embedding] Error extracting embedding: {e}")
        return None

@app.route('/health', methods=['GET'])
def health():
    """Health check endpoint"""
    return jsonify({
        'status': 'healthy',
        'model': model_name if face_model else 'not_loaded'
    })

@app.route('/embed', methods=['POST'])
def embed():
    """
    Embed a face image
    Request body:
    {
        "image_base64": "<base64_encoded_image>",
        "model": "face-v1"  # optional, for versioning
    }
    Response:
    {
        "embedding": [...],  # normalized vector
        "dimension": 512,
        "model": "buffalo_l"
    }
    """
    if not face_model:
        return jsonify({'error': 'Model not loaded'}), 503
    
    try:
        data = request.get_json()
        if not data:
            return jsonify({'error': 'Invalid JSON'}), 400
        
        image_base64 = data.get('image_base64')
        if not image_base64:
            return jsonify({'error': 'image_base64 required'}), 400
        
        embedding = extract_embedding(image_base64)
        
        if embedding is None:
            return jsonify({'error': 'Unable to extract embedding from image'}), 400
        
        return jsonify({
            'embedding': embedding,
            'dimension': len(embedding),
            'model': model_name
        })
    
    except Exception as e:
        logger.error(f"[Embedding] Embed request error: {e}")
        return jsonify({'error': str(e)}), 500

@app.route('/batch-embed', methods=['POST'])
def batch_embed():
    """
    Embed multiple face images
    Request body:
    {
        "images": [
            {"id": "1", "image_base64": "..."},
            {"id": "2", "image_base64": "..."}
        ]
    }
    Response:
    {
        "results": [
            {"id": "1", "embedding": [...], "error": null},
            {"id": "2", "embedding": null, "error": "No face detected"}
        ]
    }
    """
    if not face_model:
        return jsonify({'error': 'Model not loaded'}), 503
    
    try:
        data = request.get_json()
        if not data:
            return jsonify({'error': 'Invalid JSON'}), 400
        
        images = data.get('images', [])
        if not images:
            return jsonify({'error': 'images array required'}), 400
        
        results = []
        for img_data in images:
            img_id = img_data.get('id')
            image_base64 = img_data.get('image_base64')
            
            embedding = None
            error = None
            
            if not image_base64:
                error = 'image_base64 required'
            else:
                embedding = extract_embedding(image_base64)
                if embedding is None:
                    error = 'Unable to extract embedding from image'
            
            results.append({
                'id': img_id,
                'embedding': embedding,
                'error': error
            })
        
        return jsonify({'results': results})
    
    except Exception as e:
        logger.error(f"[Embedding] Batch embed request error: {e}")
        return jsonify({'error': str(e)}), 500

if __name__ == '__main__':
    logger.info("[Embedding] Starting embedding service on 0.0.0.0:5000")
    app.run(host='0.0.0.0', port=5000, debug=False)
