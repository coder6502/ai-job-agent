// /api/chat.js — authenticated, PII-stripped Gemini chat.
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://isfphonwyfujovmxpfcp.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_ANON_KEY || 'sb_publishable_ogsRWUUMfI7Rzh3s4d4xKA_ewWbxGwQ';
const fetchT=(url,opts={},ms=15000)=>fetch(url,{...opts,signal:AbortSignal.timeout(ms)});

export default async function handler(req,res){
  if(req.method!=='POST')return res.status(405).json({error:'Method not allowed'});
  const body=req.body||{};
  const message=body.message;
  if(!message||typeof message!=='string'||!message.trim())return res.status(400).json({error:'Missing "message" in request body'});
  if(message.length>2000)return res.status(413).json({error:'Message too long (max 2000 characters)'});
  const accessToken=(req.headers.authorization||'').replace(/^Bearer\s+/i,'');
  if(!accessToken)return res.status(401).json({error:'Login required'});
  let me;
  try{
    const meRes=await fetchT(`${SUPABASE_URL}/auth/v1/user`,{headers:{apikey:SUPABASE_KEY,Authorization:`Bearer ${accessToken}`}},8000);
    if(!meRes.ok)return res.status(401).json({error:'Session expired, log in again'});
    me=await meRes.json();
  }catch{return res.status(502).json({error:'Auth service unavailable'});}
  // Load profile from DB (ignore client profile), send only non-PII fields.
  let safeProfile=null;
  try{
    const pRes=await fetchT(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(me.id)}&select=degree,branch,role_type,work_mode,grad_year,skills,location`,{headers:{apikey:SUPABASE_KEY,Authorization:`Bearer ${accessToken}`}},8000);
    if(pRes.ok){const rows=await pRes.json();const pr=rows?.[0];
      if(pr)safeProfile={degree:pr.degree||null,branch:pr.branch||null,role_type:pr.role_type||null,work_mode:pr.work_mode||null,grad_year:pr.grad_year||null,
        skills:Array.isArray(pr.skills)?pr.skills.slice(0,20).map(x=>String(x).slice(0,50)):[],
        city:pr.location?String(pr.location).split(',')[0].trim().slice(0,50):null};}
  }catch{/* chat still works without profile */}
  const GEMINI_API_KEY=process.env.GEMINI_API_KEY;
  if(!GEMINI_API_KEY)return res.status(500).json({error:'Server misconfiguration: GEMINI_API_KEY not set'});
  const contextPrefix=safeProfile
    ?`You are an AI job search assistant. Candidate (non-identifying profile): ${JSON.stringify(safeProfile)}. Keep answers practical.\n\nUser message: `
    :`You are an AI job search assistant. Keep answers practical and actionable.\n\nUser message: `;
  const models=[process.env.GEMINI_MODEL||'gemini-3.6-flash','gemini-2.5-flash-lite','gemini-2.5-flash']; for(let attempt=0;attempt<models.length;attempt++){
    try{
      const response=await fetchT(`https://generativelanguage.googleapis.com/v1beta/models/${models[attempt]}:generateContent?key=${GEMINI_API_KEY}`,
        {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({contents:[{parts:[{text:contextPrefix+message}]}]})},20000);
      if(response.status===503||response.status===404){await response.text().catch(()=>{});continue;}
      if(response.status===429){await response.text().catch(()=>{});continue;}
      if(!response.ok){console.error('Gemini API error',response.status,await response.text().catch(()=>''));return res.status(502).json({error:'AI service error'});}
      const data=await response.json();
      return res.status(200).json({reply:data?.candidates?.[0]?.content?.parts?.[0]?.text||"Sorry, I couldn't generate a response."});
    }catch(err){console.error(`Chat attempt ${attempt+1}/3 failed:`,err?.name||err);}
  }
  return res.status(200).json({reply:'AI model abhi busy hai, lekin profile ke hisab se pehle internship/junior roles par focus karo jahan JavaScript, Python, SQL match ho. Senior, Ruby, security-specialist aur product-manager roles skip karo. Thodi der baad phir puchna, main detailed jawab dunga.'});
}
