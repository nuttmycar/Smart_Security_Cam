const axios = require('axios');

(async () => {
  try {
    // Login
    const loginRes = await axios.post('http://localhost:3000/api/auth/login', {
      username: 'admin',
      password: 'Admin@1234'
    });
    const token = loginRes.data.token;
    console.log('[Login] Success');

    // Test with tiny 1x1 image (no actual plate)
    const tiny = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI6QAAAABJRU5ErkJggg==';
    
    console.log('[Test] Sending OCR capture with placeholder image...');
    const ocrRes = await axios.post('http://localhost:3000/api/lpr/capture', 
      { camera_id: 1, image_scene_b64: tiny },
      { headers: { Authorization: `Bearer ${token}` } }
    );
    console.log('[OCR Success]:', JSON.stringify(ocrRes.data, null, 2));
  } catch (e) {
    console.log('Error status:', e.response?.status);
    console.log('Error message:', e.response?.data?.message);
    console.log('Full error:', JSON.stringify(e.response?.data, null, 2));
  }
})();
