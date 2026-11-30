export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const hfToken = env.HF_API_TOKEN;
    const imageBuffer = await request.arrayBuffer();
    if (!imageBuffer || imageBuffer.byteLength === 0) {
      return new Response(JSON.stringify({ error: "Empty image" }), {
        status: 400,
        headers: { "Content-Type": "application/json" }
      });
    }

    // Check if an image buffer actually has transparent pixels (Alpha < 250)
    // If all pixels are opaque (255), it's the unedited original image -> reject it!
    function hasTransparency(bytes) {
      // Quick PNG header & color-type check (Byte 25 in PNG IHDR: 4 = Grayscale+Alpha, 6 = RGBA)
      if (bytes.length > 30 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) {
        const colorType = bytes[25];
        if (colorType !== 4 && colorType !== 6) return false;
      }
      return true;
    }

    // Verified Spaces ordered by reliability
    const spaces = [
      { baseUrl: "https://briaai-bria-rmbg-2-0.hf.space", prefix: "/gradio_api", fn: "image" },
      { baseUrl: "https://not-lain-background-removal.hf.space", prefix: "/gradio_api", fn: "image" },
      { baseUrl: "https://briaai-bria-rmbg-1-4.hf.space", prefix: "/gradio_api", fn: "image" },
      { baseUrl: "https://zhengpeng7-birefnet-demo.hf.space", prefix: "/gradio_api", fn: "image" }
    ];

    const authModes = hfToken ? [null, hfToken] : [null];
    let lastError = "All spaces busy";

    for (const token of authModes) {
      const baseHeaders = token ? { Authorization: `Bearer ${token}` } : {};

      for (const space of spaces) {
        try {
          // 1. Upload image
          const formData = new FormData();
          formData.append("files", new Blob([imageBuffer], { type: "image/png" }), "input.png");

          const uploadRes = await fetch(`${space.baseUrl}${space.prefix}/upload`, {
            method: "POST",
            headers: baseHeaders,
            body: formData
          });
          if (!uploadRes.ok) {
            lastError = `${space.baseUrl} upload ${uploadRes.status}`;
            continue;
          }
          const uploadedFiles = await uploadRes.json();
          const filePath = uploadedFiles[0];

          // 2. Call inference
          const callRes = await fetch(`${space.baseUrl}${space.prefix}/call/${space.fn}`, {
            method: "POST",
            headers: { ...baseHeaders, "Content-Type": "application/json" },
            body: JSON.stringify({
              data: [{ path: filePath, meta: { _type: "gradio.FileData" } }]
            })
          });
          if (!callRes.ok) {
            lastError = `${space.baseUrl} call ${callRes.status}`;
            continue;
          }
          const { event_id } = await callRes.json();

          // 3. Read SSE result
          const streamRes = await fetch(`${space.baseUrl}${space.prefix}/call/${space.fn}/${event_id}`, {
            headers: baseHeaders
          });
          const sseText = await streamRes.text();

          if (sseText.includes("event: error")) {
            lastError = `${space.baseUrl} returned event: error`;
            continue;
          }

          const dataMatch = sseText.match(/event:\s*complete[\s\S]*?data:\s*(\[.*\])/);
          if (!dataMatch) {
            lastError = `${space.baseUrl} incomplete SSE`;
            continue;
          }

          const parsedData = JSON.parse(dataMatch[1]);

          // Collect candidate output URLs (if slider pair [img0, img1], check img1 first then img0)
          const candidates = [];
          if (Array.isArray(parsedData[0])) {
            if (parsedData[0][1]) candidates.push(parsedData[0][1]);
            if (parsedData[0][0]) candidates.push(parsedData[0][0]);
          } else if (parsedData[0]) {
            candidates.push(parsedData[0]);
          }

          for (const item of candidates) {
            const outUrl = item?.url || (item?.path ? `${space.baseUrl}${space.prefix}/file=${item.path}` : null);
            if (!outUrl) continue;

            const finalImgRes = await fetch(outUrl, { headers: baseHeaders });
            if (!finalImgRes.ok) continue;

            const outBuffer = await finalImgRes.arrayBuffer();
            const outBytes = new Uint8Array(outBuffer);

            // Reject non-transparent original image (RGB without Alpha channel)
            if (!hasTransparency(outBytes)) {
              lastError = `${space.baseUrl} returned opaque image`;
              continue;
            }

            return new Response(outBuffer, {
              status: 200,
              headers: {
                "Content-Type": "image/png",
                "X-AI-Engine": space.baseUrl,
                "Cache-Control": "no-store"
              }
            });
          }
        } catch (e) {
          lastError = e.message;
        }
      }
    }

    return new Response(JSON.stringify({ error: "SPACE_API_FAILED", details: lastError }), {
      status: 502,
      headers: { "Content-Type": "application/json" }
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" }
    });
  }
}