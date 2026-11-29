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

    // Convert ArrayBuffer to Base64 safely in Cloudflare Worker
    const bytes = new Uint8Array(imageBuffer);
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    const base64Img = `data:image/png;base64,${btoa(binary)}`;

    const headers = { "Content-Type": "application/json" };
    if (hfToken) headers["Authorization"] = `Bearer ${hfToken}`;

    // 1. Call Hugging Face Router with Base64 payload
    const routerRes = await fetch(
      "https://router.huggingface.co/hf-inference/models/briaai/RMBG-1.4",
      {
        method: "POST",
        headers,
        body: JSON.stringify({ inputs: btoa(binary) })
      }
    );

    if (routerRes.ok) {
      const outBlob = await routerRes.blob();
      return new Response(outBlob, {
        status: 200,
        headers: { "Content-Type": "image/png", "Cache-Control": "no-store" }
      });
    }

    const errText = await routerRes.text();
    return new Response(
      JSON.stringify({
        error: "HF_API_FAILED",
        status: routerRes.status,
        details: errText
      }),
      {
        status: routerRes.status,
        headers: { "Content-Type": "application/json" }
      }
    );
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" }
    });
  }
}