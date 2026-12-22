import {useCallback,useEffect,useId,useMemo,useRef,useState} from "react";
import {supabase} from "./lib/supabase";
import MoneyInput from "./MoneyInput";
import AgentSearchSelect from "./AgentSearchSelect";
import {Upload,RefreshCw,Search,CheckCircle2,XCircle,AlertCircle,FileText,Send,Save,Building2,Trash2,ReceiptText,Printer,Mail,Pencil,Paperclip,Clock,ShieldCheck} from "lucide-react";
import { PDFDocument } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const blank={property_address:"",street_number:"",street_name:"",unit_number:"",city:"",province:"ON",postal_code:"",seller_type:"INDIVIDUAL",seller_first_name:"",seller_last_name:"",seller_company_name:"",seller_representative_first_name:"",seller_representative_last_name:"",seller_name:"",seller_phone:"",seller_email:"",seller_mailing_address:"",additional_sellers:[],property_classification:"RESIDENTIAL",property_type:"RESIDENTIAL",listing_type:"SALE",asking_price:"",listing_start_date:"",listing_expiry_date:"",notes:""};
const splitPersonName=value=>{const parts=String(value||"").trim().split(/\s+/).filter(Boolean);return {first_name:parts.shift()||"",last_name:parts.join(" ")}};
const sellerIsCompany=seller=>String(seller?.seller_type||seller?.type||seller?.entity_type||"").toUpperCase()==="COMPANY"||!!String(seller?.company_name||"").trim()||/\b(INC|INCORPORATED|LTD|LIMITED|CORP|CORPORATION|LLC|HOLDINGS|LP|LLP)\.?$/i.test(String(seller?.name||seller?.seller_name||[seller?.first_name,seller?.last_name].filter(Boolean).join(" ")||"").trim());
const sellerFullName=seller=>{if(sellerIsCompany(seller)){const company=String(seller?.company_name||seller?.name||seller?.seller_name||"").trim();const rep=[seller?.representative_first_name,seller?.representative_last_name].filter(Boolean).join(" ").trim();return [company,rep?"Attn: "+rep:""].filter(Boolean).join(" — ")}return [seller?.first_name,seller?.last_name].filter(Boolean).join(" ").trim()||String(seller?.name||seller?.seller_name||"").trim()};
const sellerToForm=(seller={},fallbackName="")=>{const legacyName=String(seller?.name||seller?.seller_name||fallbackName||[seller?.first_name,seller?.last_name].filter(Boolean).join(" ")||"").trim();const company=sellerIsCompany({...seller,name:legacyName});const person=splitPersonName(legacyName);return {seller_type:company?"COMPANY":"INDIVIDUAL",first_name:String(seller?.first_name||(!company?person.first_name:"")||""),last_name:String(seller?.last_name||(!company?person.last_name:"")||""),company_name:String(seller?.company_name||(company?legacyName:"")||""),representative_first_name:String(seller?.representative_first_name||""),representative_last_name:String(seller?.representative_last_name||""),phone:String(seller?.phone||""),email:String(seller?.email||""),mailing_address:String(seller?.mailing_address||"")}};
const uniqueSellers=items=>{const seen=new Set();return (items||[]).map(item=>({...item,name:sellerFullName(item)})).filter(item=>{const key=String(item.name||"").toLowerCase().replace(/[^a-z0-9]/g,"");if(!key||seen.has(key))return false;seen.add(key);return true})};
const formatStreetAddress=(streetNumber,streetName)=>[String(streetNumber||"").trim(),String(streetName||"").trim()].filter(Boolean).join(" ");
function splitStreetAddress(address,streetNumber="",streetName=""){
 const number=String(streetNumber||"").trim(),name=String(streetName||"").trim();
 if(number||name)return {street_number:number,street_name:name};
 const raw=String(address||"").trim();
 const matched=raw.match(/^(\d+[A-Za-z]?(?:[-/]\d+[A-Za-z]?)?)\s+(.+)$/);
 return matched?{street_number:matched[1],street_name:matched[2]}:{street_number:"",street_name:raw};
}
const recoGuide={code:"RECO_INFORMATION_GUIDE",label:"RECO Information Guide",required:true};
const defaults=[{code:"LISTING_AGREEMENT",label:"Listing Agreement",required:true},{code:"MLS_DATA",label:"MLS Data / Listing Information",required:true},{code:"PROPERTY_DETAILS",label:"Property Details / Feature Sheet",required:true},{code:"SELLER_DIRECTION",label:"Seller Direction / Authorization",required:true},{code:"ID_FINTRAC",label:"Identification / FINTRAC",required:true},recoGuide,{code:"LISTING_CANCELLATION",label:"Listing Cancellation Agreement",required:false},{code:"OTHER",label:"Other Supporting Documents",required:false}];
const fieldStyle={width:"100%",boxSizing:"border-box",minHeight:36,padding:"7px 9px",border:"1px solid #d0d5dd",borderRadius:6};
const labelStyle={display:"grid",gap:4,fontSize:12,fontWeight:600};
let lastWorkspaceFormEditAt=0;
function useAutoRefresh(load,enabled=true){const channelId=useId();const loadRef=useRef(load);const running=useRef(false);loadRef.current=load;useEffect(()=>{if(!enabled)return;const markEdit=e=>{const target=e.target;if(target instanceof HTMLElement&&target.matches("input,textarea,select,[contenteditable=true]"))lastWorkspaceFormEditAt=Date.now()};document.addEventListener("input",markEdit,true);document.addEventListener("change",markEdit,true);const channel=supabase?.channel("dv-listings-live-"+channelId).on("postgres_changes",{event:"*",schema:"public",table:"dv_accounting_listing_submissions"},()=>{if(Date.now()-lastWorkspaceFormEditAt>=15000)loadRef.current()}).on("postgres_changes",{event:"*",schema:"public",table:"dv_accounting_listings"},()=>{if(Date.now()-lastWorkspaceFormEditAt>=15000)loadRef.current()}).on("postgres_changes",{event:"*",schema:"public",table:"dv_accounting_transactions"},()=>{if(Date.now()-lastWorkspaceFormEditAt>=15000)loadRef.current()}).subscribe();const timer=setInterval(()=>{if(document.visibilityState==="hidden"||running.current||Date.now()-lastWorkspaceFormEditAt<15*60*1000)return;const active=document.activeElement;if(active instanceof HTMLElement&&active.matches("input,textarea,select,[contenteditable=true]"))return;if(document.querySelector(".overlay .modal,.modal[role=dialog]"))return;running.current=true;Promise.resolve().then(()=>loadRef.current()).catch(()=>{}).finally(()=>{running.current=false})},180000);return()=>{clearInterval(timer);if(channel)supabase.removeChannel(channel);document.removeEventListener("input",markEdit,true);document.removeEventListener("change",markEdit,true)}},[enabled])}
const statusLabel=s=>({DRAFT:"Draft",SUBMITTED:"Awaiting review",NEEDS_CHANGES:"Changes requested",APPROVED:"Approved — awaiting MLS",APPROVED_WITH_CHANGES:"Approved with minor changes — awaiting MLS",PUBLISHED:"Published to MLS",CANCELLED:"Cancelled"}[s]||s||"—");

function ListingDepositInstructions({ listings, agents, user, adminMode=false, onBack }) {
 const [listingId,setListingId]=useState("");
 const [recipient,setRecipient]=useState({name:"",email:""});
 const [history,setHistory]=useState([]);
 const [propertyEmails,setPropertyEmails]=useState([]);
 const [propertyUploads,setPropertyUploads]=useState([]);
 const [propertyHistoryBusy,setPropertyHistoryBusy]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const [message,setMessage]=useState("");
 const selected=listings.find(row=>row.id===listingId)||null;
 const address=row=>[row?.property_address,row?.unit_number?"Unit "+row.unit_number:"",row?.city,row?.province,row?.postal_code].filter(Boolean).join(", ");
 const agentName=row=>{const a=agents.find(x=>x.id===row?.agent_id);return a?[a.first_name,a.last_name].filter(Boolean).join(" "):"Assigned agent"};
 async function loadHistory(){
  if(!supabase)return;
  const {data,error:e}=await supabase.functions.invoke("trust-account-information",{body:{action:"get_deposit_instructions_history"}});
  if(e||data?.error){setError(data?.error||e?.message||"Could not load deposit-instructions history.");return}
  setHistory(data?.history||[]);
 }
 async function loadPropertyHistory(id){if(!id){setPropertyEmails([]);setPropertyUploads([]);return}setPropertyHistoryBusy(true);try{const {data,error}=await supabase.functions.invoke("trust-account-information",{body:{action:"get_deposit_receipt_uploads",listingId:id}});if(error||data?.error)throw new Error(data?.error||error?.message||"Could not load property deposit history.");setPropertyEmails(data?.emails||[]);setPropertyUploads(data?.uploads||[])}catch(err){setError(err?.message||"Could not load property deposit history.")}finally{setPropertyHistoryBusy(false)}}
 useEffect(()=>{loadHistory()},[]);
 useEffect(()=>{loadPropertyHistory(listingId)},[listingId]);
 async function send(e){
  e.preventDefault();setError("");setMessage("");
  if(!selected){setError("Select a listing first.");return}
  const email=recipient.email.trim().toLowerCase();
  if(!recipient.name.trim()||!/^([^\s@]+)@([^\s@]+)\.[^\s@]+$/.test(email)){setError("Enter the buyer's agent name and a valid email address.");return}
  setBusy(true);
  try{
   const {data,error:e}=await supabase.functions.invoke("trust-account-information",{body:{action:"send_deposit_instructions",listingId:selected.id,recipientName:recipient.name.trim(),recipientEmail:email}});
   if(e)throw e;if(data?.error)throw new Error(data.error);
   setMessage(data?.message||"Deposit instructions PDF attached and emailed to the buyer's agent.");
   setRecipient({name:"",email:""});await loadHistory();
  }catch(err){setError(err?.message||"Could not send deposit instructions.")}
  finally{setBusy(false)}
 }
 return <><div className="pagehead"><div><h1>Send Deposit Instructions</h1><p>Send the brokerage's Real Estate Trust deposit instructions to the buyer's agent for a specific listing.</p></div><button type="button" className="secondary" onClick={onBack}>Back to Listings</button></div>
 <section className="panel" style={{maxWidth:1050}}>
  <div className="notice"><FileText size={17}/> The Dream Valley Realty Trust Account Information PDF will be attached automatically to the email.</div>
  <form onSubmit={send}>
   <div className="formgrid">
    <label>Listing / property *
     <select required value={listingId} onChange={e=>setListingId(e.target.value)}>
      <option value="">Select a listing</option>
      {listings.map(row=><option key={row.id} value={row.id}>{address(row)}{row.mls_number?" · MLS "+row.mls_number:""}</option>)}
     </select>
    </label>
    <label>Buyer's agent name *<input required maxLength={160} value={recipient.name} onChange={e=>setRecipient(v=>({...v,name:e.target.value}))} placeholder="Buyer's agent full name"/></label>
    <label>Buyer's agent email *<input required type="email" maxLength={254} value={recipient.email} onChange={e=>setRecipient(v=>({...v,email:e.target.value}))} placeholder="agent@brokerage.ca"/></label>
   </div>
   {selected&&<div className="notice" style={{marginTop:12}}><strong>Property:</strong> {address(selected)}<div style={{marginTop:3}}><strong>Assigned agent:</strong> {agentName(selected)}</div></div>}
   <p className="muted" style={{marginTop:12}}>The email includes the property address, trust instructions PDF, and a secure receipt-upload link active for 7 days. The buyer’s agent can upload multiple PDF or image receipts.</p>
   {error&&<div className="error" role="alert" style={{marginBottom:12}}>{error}</div>}
   {message&&<div className="notice" role="status" style={{marginBottom:12}}>{message}</div>}
   <button className="primary" disabled={busy||!selected}>{busy?"Sending email with PDF…":"Send Deposit Instructions"}</button>
  </form>
 </section>
 <section className="panel tablewrap" style={{maxWidth:1200,marginTop:18}}>
  <div className="paneltitle"><h2>Deposit Instructions Sharing History</h2><button type="button" className="secondary" onClick={loadHistory}>Refresh</button></div>
  <table><thead><tr><th>Sent</th><th>Property</th><th>Buyer’s agent</th><th>Sent by</th><th>Attachment</th><th>Status</th></tr></thead><tbody>
   {history.map(row=><tr key={row.id}><td>{row.sent_at?new Date(row.sent_at).toLocaleString():"—"}</td><td>{row.property_address||"—"}</td><td>{row.recipient_name}<div className="muted">{row.recipient_email}</div></td><td>{row.sent_by_email||"—"}</td><td>Trust Account Information PDF</td><td>{row.status}</td></tr>)}
   {!history.length&&<tr><td colSpan="6">No deposit instructions have been sent.</td></tr>}
  </tbody></table>
 </section>
 {selected&&<PropertyDepositCommunicationHistory listingId={selected.id} propertyAddress={address(selected)} adminMode={adminMode}/> }
 </>;
}


function PropertyDepositCommunicationHistory({listingId,propertyAddress,adminMode=false}){
 const [emails,setEmails]=useState([]),[uploads,setUploads]=useState([]),[canDelete,setCanDelete]=useState(false),[loading,setLoading]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 async function load(){
  if(!listingId)return;
  setLoading(true);setError("");
  try{
   const {data,error}=await supabase.functions.invoke("trust-account-information",{body:{action:"get_deposit_receipt_uploads",listingId}});
   if(error||data?.error)throw new Error(data?.error||error?.message||"Could not load deposit communication history.");
   setEmails(data?.emails||[]);setUploads(data?.uploads||[]);setCanDelete(data?.can_delete===true);
  }catch(err){setError(err?.message||"Could not load deposit communication history.")}
  finally{setLoading(false)}
 }
 useEffect(()=>{load()},[listingId]);
 async function removeReceipt(file){
  if(!adminMode||!window.confirm("Permanently delete this uploaded receipt? This cannot be undone."))return;
  setError("");setNotice("");
  const {data,error}=await supabase.functions.invoke("trust-account-information",{body:{action:"delete_deposit_receipt_upload",uploadId:file.id}});
  if(error||data?.error){setError(data?.error||error?.message||"Could not delete receipt.");return}
  setNotice("Receipt deleted.");await load();
 }
 async function removeEmail(row){
  if(!adminMode||!window.confirm("Delete this deposit-instruction email log and all receipt files uploaded through its link? This cannot be undone."))return;
  setError("");setNotice("");
  const {data,error}=await supabase.functions.invoke("trust-account-information",{body:{action:"delete_deposit_instruction_email_log",emailLogId:row.id}});
  if(error||data?.error){setError(data?.error||error?.message||"Could not delete email log.");return}
  setNotice(data?.message||"Email log deleted.");await load();
 }
 return <section className="panel tablewrap" style={{maxWidth:1200,marginTop:18}}>
  <div className="paneltitle"><div><h2>Deposit Instructions & Receipt History</h2><p className="muted">{propertyAddress}</p></div><button type="button" className="secondary" onClick={load} disabled={loading}><RefreshCw size={14}/>{loading?"Loading…":"Refresh"}</button></div>
  {error&&<div className="error" role="alert">{error}</div>}{notice&&<div className="notice" role="status">{notice}</div>}
  <h3>Deposit instruction emails</h3><table><thead><tr><th>Sent</th><th>Recipient</th><th>Sent by</th><th>Status</th><th>Upload link expiry</th>{canDelete&&<th>Admin</th>}</tr></thead><tbody>
   {emails.map(row=><tr key={row.id}><td>{row.sent_at?new Date(row.sent_at).toLocaleString():"—"}</td><td>{row.recipient_name}<div className="muted">{row.recipient_email}</div></td><td>{row.sent_by_email||"—"}</td><td>{row.status}{row.error_message?<div className="muted">{row.error_message}</div>:null}</td><td>{row.link_expires_at?new Date(row.link_expires_at).toLocaleString():"—"}</td>{canDelete&&<td><button type="button" className="secondary" onClick={()=>removeEmail(row)}><Trash2 size={13}/> Delete log</button></td>}</tr>)}
   {!emails.length&&<tr><td colSpan={canDelete?6:5}>No deposit instruction emails for this property.</td></tr>}
  </tbody></table>
  <h3 style={{marginTop:18}}>Uploaded deposit receipts</h3><table><thead><tr><th>Uploaded</th><th>File</th><th>Size</th><th>Open</th>{adminMode&&<th>Admin</th>}</tr></thead><tbody>
   {uploads.map(file=><tr key={file.id}><td>{new Date(file.uploaded_at).toLocaleString()}</td><td>{file.file_name}</td><td>{Math.max(1,Math.round(Number(file.file_size||0)/1024))} KB</td><td>{file.download_url?<a href={file.download_url} target="_blank" rel="noreferrer">Open file</a>:"Unavailable"}</td>{canDelete&&<td><button type="button" className="secondary" onClick={()=>removeReceipt(file)}><Trash2 size={13}/> Delete receipt</button></td>}</tr>)}
   {!uploads.length&&<tr><td colSpan={canDelete?5:4}>No receipts uploaded yet.</td></tr>}
  </tbody></table>
 </section>;
}


function ListingExpensesPanel({listingId,listingStatus}){
 const [items,setItems]=useState([]),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [apItems,setApItems]=useState([]);
 const empty=()=>({id:"",description:"",supplier_name:"",invoice_number:"",quantity:"1",unit_price:"",receipt:null,existingReceiptPath:"",existingReceiptName:""});
 const [draft,setDraft]=useState(empty);
 const total=items.reduce((sum,x)=>sum+Number(x.line_total??Number(x.quantity||1)*Number(x.unit_price||0)),0);
 const apTotal=apItems.reduce((sum,x)=>sum+Number(x.amount||0)+Number(x.hst_amount||0),0);
 const money=n=>new Intl.NumberFormat("en-CA",{style:"currency",currency:"CAD"}).format(Number(n||0));
 async function load(){if(!listingId)return;setLoading(true);setError("");const [{data,error},{data:apData,error:apError}]=await Promise.all([supabase.from("dv_listing_expenses").select("id,description,supplier_name,quantity,unit_price,line_total,invoice_number,receipt_storage_path,receipt_file_name,reimbursement_status,created_at").eq("listing_id",listingId).order("created_at",{ascending:true}),supabase.from("dv_accounting_expenses").select("id,expense_date,vendor,invoice_number,category,description,amount,hst_amount,payment_status,approval_status,voided_at").eq("related_record_type","LISTING").eq("related_listing_id",listingId).is("voided_at",null).order("expense_date",{ascending:false})]);if(error)setError("Could not load listing expenses: "+error.message);else setItems(data||[]);if(apError)setError(prev=>[prev,"Could not load linked A/P invoices: "+apError.message].filter(Boolean).join(" "));else setApItems(apData||[]);setLoading(false)}
 useEffect(()=>{load()},[listingId]);
 function edit(item){setDraft({id:item.id,description:item.description||"",supplier_name:item.supplier_name||"",invoice_number:item.invoice_number||"",quantity:String(item.quantity??1),unit_price:String(item.unit_price??""),receipt:null,existingReceiptPath:item.receipt_storage_path||"",existingReceiptName:item.receipt_file_name||""});setNotice("");setError("")}
 async function save(e){e.preventDefault();const quantity=Number(draft.quantity||0),unitPrice=Number(draft.unit_price||0);if(!draft.description.trim()){setError("Enter an expense description.");return}if(!(quantity>0)||!(unitPrice>0)){setError("Enter a quantity and amount greater than zero.");return}const existing=items.find(x=>x.id===draft.id);if(existing&&String(existing.reimbursement_status||"NOT_REIMBURSED")!=="NOT_REIMBURSED"){setError("This expense is already reimbursed or in progress and cannot be edited.");return}setSaving(true);setError("");setNotice("");try{const payload={listing_id:listingId,supplier_contact_id:null,description:draft.description.trim(),supplier_name:draft.supplier_name.trim(),invoice_number:draft.invoice_number.trim()||null,quantity,unit_price:unitPrice,currency_code:"CAD"};let row;if(draft.id){const {data,error}=await supabase.from("dv_listing_expenses").update(payload).eq("id",draft.id).eq("reimbursement_status","NOT_REIMBURSED").select().single();if(error)throw error;row=data}else{const {data,error}=await supabase.from("dv_listing_expenses").insert(payload).select().single();if(error)throw error;row=data}if(draft.receipt){const safe=draft.receipt.name.replace(/[^a-zA-Z0-9._-]/g,"_").slice(-100);const path="listing-expenses/"+listingId+"/"+row.id+"/"+Date.now()+"-"+safe;const upload=await supabase.storage.from("dv-trade-documents").upload(path,draft.receipt,{contentType:draft.receipt.type||"application/octet-stream",upsert:false});if(upload.error)throw new Error("Expense saved, but receipt upload failed: "+upload.error.message);const {data:linked,error:linkError}=await supabase.from("dv_listing_expenses").update({receipt_storage_path:path,receipt_file_name:draft.receipt.name}).eq("id",row.id).select().single();if(linkError)throw new Error("Receipt uploaded but could not be linked to the expense: "+linkError.message);row=linked}setItems(prev=>draft.id?prev.map(x=>x.id===row.id?row:x):[...prev,row]);setDraft(empty());setNotice("Listing expense saved. No trust or general-ledger transaction was created.");}catch(err){setError(err?.message||"Could not save listing expense.")}finally{setSaving(false)}}
 async function remove(item){if(String(item.reimbursement_status||"NOT_REIMBURSED")!=="NOT_REIMBURSED"){setError("This expense cannot be deleted because reimbursement has started or completed.");return}if(!window.confirm("Delete this listing expense? This cannot be undone."))return;setSaving(true);setError("");try{const {error}=await supabase.from("dv_listing_expenses").delete().eq("id",item.id).eq("reimbursement_status","NOT_REIMBURSED");if(error)throw error;if(item.receipt_storage_path){const {error:storageError}=await supabase.storage.from("dv-trade-documents").remove([item.receipt_storage_path]);if(storageError)console.warn("Expense deleted but receipt file could not be removed:",storageError.message)}setItems(prev=>prev.filter(x=>x.id!==item.id));if(draft.id===item.id)setDraft(empty());setNotice("Expense deleted.")}catch(err){setError(err?.message||"Could not delete listing expense.")}finally{setSaving(false)}}
 async function openReceipt(item){if(!item.receipt_storage_path)return;const {data,error}=await supabase.storage.from("dv-trade-documents").createSignedUrl(item.receipt_storage_path,300);if(error){setError("Could not open receipt: "+error.message);return}if(data?.signedUrl)window.open(data.signedUrl,"_blank","noopener,noreferrer")}
 const closed=/SOLD|LEASED|CLOSED|COMPLETED/i.test(String(listingStatus||""));
 return <section className="panel" style={{marginTop:16,padding:14,border:"1px solid #d0d5dd"}}>
  <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,flexWrap:"wrap"}}><div><h3 style={{margin:"0 0 4px",fontSize:15}}>Listing Expenses</h3><p className="muted" style={{margin:"4px 0",fontSize:12}}>Combined property expenses: <strong>{money(total+apTotal)}</strong> · Direct listing expenses: {money(total)} · Vendor A/P invoices: {money(apTotal)}</p><p className="muted" style={{margin:0,fontSize:12}}>Record landlord-related costs before closing or approval. Expenses are not posted to Trust or the General Ledger here.</p></div><button type="button" className="secondary" disabled={loading||saving} onClick={load}><RefreshCw size={14}/> Refresh</button></div>
  {error&&<div className="error" role="alert" style={{marginTop:10}}>{error}</div>}{notice&&<div className="notice" role="status" style={{marginTop:10}}>{notice}</div>}
  {loading?<p className="muted">Loading expenses…</p>:<><div style={{overflowX:"auto",marginTop:12}}><table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}><thead><tr style={{textAlign:"left",background:"#f8fafc"}}>{["Description","Supplier","Invoice #","Qty","Unit Cost","Total","Receipt","Actions"].map(h=><th key={h} style={{padding:8,borderBottom:"1px solid #d0d5dd"}}>{h}</th>)}</tr></thead><tbody>{items.map(item=><tr key={item.id}><td style={{padding:8,borderBottom:"1px solid #eaecf0"}}>{item.description||"Listing expense"}</td><td style={{padding:8,borderBottom:"1px solid #eaecf0"}}>{item.supplier_name||"—"}</td><td style={{padding:8,borderBottom:"1px solid #eaecf0"}}>{item.invoice_number||"—"}</td><td style={{padding:8,borderBottom:"1px solid #eaecf0"}}>{item.quantity}</td><td style={{padding:8,borderBottom:"1px solid #eaecf0",whiteSpace:"nowrap"}}>{money(item.unit_price)}</td><td style={{padding:8,borderBottom:"1px solid #eaecf0",whiteSpace:"nowrap"}}>{money(item.line_total??Number(item.quantity||1)*Number(item.unit_price||0))}</td><td style={{padding:8,borderBottom:"1px solid #eaecf0"}}>{item.receipt_storage_path?<button type="button" className="textbutton" onClick={()=>openReceipt(item)}>{item.receipt_file_name||"Open receipt"}</button>:"—"}</td><td style={{padding:8,borderBottom:"1px solid #eaecf0",whiteSpace:"nowrap"}}>{String(item.reimbursement_status||"NOT_REIMBURSED")==="NOT_REIMBURSED"?<><button type="button" className="textbutton" onClick={()=>edit(item)}>Edit</button> <button type="button" className="textbutton" onClick={()=>remove(item)}>Delete</button></>:<span className="muted">Locked · {item.reimbursement_status}</span>}</td></tr>)}{!items.length&&<tr><td colSpan="8" style={{padding:12,textAlign:"center"}} className="muted">No expenses recorded for this listing.</td></tr>}</tbody><tfoot><tr><td colSpan="5" style={{padding:9,textAlign:"right",fontWeight:700}}>Total Listing Expenses</td><td style={{padding:9,fontWeight:700,whiteSpace:"nowrap"}}>{money(total)}</td><td colSpan="2"/></tr></tfoot></table></div>
  <h4 style={{margin:"18px 0 8px"}}>Linked Vendor Invoices (A/P)</h4><div style={{overflowX:"auto"}}><table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}><thead><tr style={{textAlign:"left",background:"#f8fafc"}}>{["Date","Vendor","Invoice #","Category","Description","Amount","HST","Total","Status"].map(h=><th key={h} style={{padding:8,borderBottom:"1px solid #d0d5dd"}}>{h}</th>)}</tr></thead><tbody>{apItems.map(item=><tr key={item.id}>{[item.expense_date||"—",item.vendor||"—",item.invoice_number||"—",item.category||"—",item.description||"—",money(item.amount),money(item.hst_amount),money(Number(item.amount||0)+Number(item.hst_amount||0)),item.payment_status||item.approval_status||"—"].map((v,i)=><td key={i} style={{padding:8,borderBottom:"1px solid #eaecf0"}}>{v}</td>)}</tr>)}{!apItems.length&&<tr><td colSpan={9} className="muted" style={{padding:8}}>No vendor invoices are linked to this listing.</td></tr>}</tbody></table></div>
  <form onSubmit={save} style={{marginTop:16,padding:12,border:"1px solid #eaecf0",borderRadius:8,display:"grid",gap:10}}><strong>{draft.id?"Edit Listing Expense":"Add Listing Expense"}</strong><div style={{display:"grid",gridTemplateColumns:"minmax(180px,2fr) minmax(120px,1fr) repeat(2,minmax(100px,1fr))",gap:8}}><label style={labelStyle}>Description *<input required maxLength="240" style={fieldStyle} value={draft.description} onChange={e=>setDraft(v=>({...v,description:e.target.value}))} placeholder="Repairs, cleaning, utilities…"/></label><label style={labelStyle}>Supplier / Payee *<input required maxLength="180" style={fieldStyle} value={draft.supplier_name} onChange={e=>setDraft(v=>({...v,supplier_name:e.target.value}))} placeholder="Vendor or service provider"/></label><label style={labelStyle}>Invoice / Reference #<input style={fieldStyle} value={draft.invoice_number} onChange={e=>setDraft(v=>({...v,invoice_number:e.target.value}))}/></label><label style={labelStyle}>Quantity<input type="number" min="0.01" step="0.01" style={fieldStyle} value={draft.quantity} onChange={e=>setDraft(v=>({...v,quantity:e.target.value}))}/></label><label style={labelStyle}>Unit Cost (CAD) *<MoneyInput min="0.01" step="0.01" style={fieldStyle} value={draft.unit_price} onChange={e=>setDraft(v=>({...v,unit_price:e.target.value}))}/></label></div><label style={labelStyle}>Invoice / Receipt (PDF or image)<input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp" style={fieldStyle} onChange={e=>setDraft(v=>({...v,receipt:e.target.files?.[0]||null}))}/>{draft.existingReceiptName&&!draft.receipt&&<small className="muted">Current file: {draft.existingReceiptName}</small>}{draft.receipt&&<small className="muted">Selected: {draft.receipt.name}</small>}</label><div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button type="submit" className="primary" disabled={saving||closed}>{saving?"Saving…":draft.id?"Save Expense Changes":"Add Expense"}</button>{draft.id&&<button type="button" className="secondary" disabled={saving} onClick={()=>setDraft(empty())}>Cancel Edit</button>}</div>{closed&&<small className="muted">This listing is marked closed. New expenses cannot be added here.</small>}</form></>}
 </section>;
}

export default function Listings({user,agentId,adminMode=false,initialSubmissionId="",initialActiveTab="PROPERTY",onSubmissionOpened,canDeleteDocuments=false,canDeleteDraftListings=false,canReceiveDeposit=false,canPrintPendingDepositReceipt=false}){
 const initialReviewOpened=useRef("");
 const listDirectoryCache=useRef(null);
  const [rows,setRows]=useState([]),[listingPage,setListingPage]=useState(0),[listingHasNext,setListingHasNext]=useState(false),[listingSearch,setListingSearch]=useState(""),[debouncedListingSearch,setDebouncedListingSearch]=useState(""),[listingView,setListingView]=useState("ALL"),[listingBranchFilter,setListingBranchFilter]=useState("ALL"),[listingTypeFilter,setListingTypeFilter]=useState("ALL"),[listingSort,setListingSort]=useState("PRICE_DESC"),[docs,setDocs]=useState([]),[activeTab,setActiveTab]=useState(initialActiveTab),[selectedRequirementCode,setSelectedRequirementCode]=useState("LISTING_AGREEMENT"),[previewDocument,setPreviewDocument]=useState(null),[previewUrl,setPreviewUrl]=useState(""),[requirements,setRequirements]=useState(defaults),[companyId,setCompanyId]=useState(""),[agents,setAgents]=useState([]),[branches,setBranches]=useState([]),[assignedAgentId,setAssignedAgentId]=useState(""),[additionalAgentIds,setAdditionalAgentIds]=useState([]),[additionalAgentSearch,setAdditionalAgentSearch]=useState(""),[selected,setSelected]=useState(null),[form,setForm]=useState({...blank}),[newListing,setNewListing]=useState(false),[isEditing,setIsEditing]=useState(false),[uploadType,setUploadType]=useState(defaults[0].code),[fileBatch,setFileBatch]=useState([]),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(""),[message,setMessage]=useState(""), [submissionReason,setSubmissionReason]=useState(""),[missingRequiredDocuments,setMissingRequiredDocuments]=useState([]),[mlsNumber,setMlsNumber]=useState(""),[exclusiveListing,setExclusiveListing]=useState(false),[adminNotes,setAdminNotes]=useState(""),[autoSplit,setAutoSplit]=useState(false),[expandedListingRequirements,setExpandedListingRequirements]=useState({}),[splitPreview,setSplitPreview]=useState(null),[splitting,setSplitting]=useState(false),[changeRequests,setChangeRequests]=useState([]),[requestText,setRequestText]=useState(""),[renamingDocumentId,setRenamingDocumentId]=useState(null),[documentNameDraft,setDocumentNameDraft]=useState(""),[fileNameDrafts,setFileNameDrafts]=useState([]);
 useEffect(()=>{const timer=setTimeout(()=>setDebouncedListingSearch(listingSearch),300);return()=>clearTimeout(timer)},[listingSearch]);
 const [depositOpen,setDepositOpen]=useState(false),[depositBanks,setDepositBanks]=useState([]),[depositSaving,setDepositSaving]=useState(false),[depositError,setDepositError]=useState(""),[depositReceipt,setDepositReceipt]=useState(null),[depositEditMode,setDepositEditMode]=useState(false),[depositEditingId,setDepositEditingId]=useState(null),[depositAttachment,setDepositAttachment]=useState(null),[depositRemoveExistingAttachment,setDepositRemoveExistingAttachment]=useState(false),[depositForm,setDepositForm]=useState({amount:"",date:new Date().toISOString().slice(0,10),received_from:"",payment_type:"CHEQUE",reference_number:"",trust_bank_account_id:""});
  const [depositHistory,setDepositHistory]=useState([]),[depositHistoryLoading,setDepositHistoryLoading]=useState(false),[depositHistoryError,setDepositHistoryError]=useState("");
 const [depositEmailLogs,setDepositEmailLogs]=useState([]);
 const [depositEmailBusy,setDepositEmailBusy]=useState(false);
 const [depositEmailDialog,setDepositEmailDialog]=useState(false),[depositEmailAgentIds,setDepositEmailAgentIds]=useState([]),[depositEmailExtraRecipients,setDepositEmailExtraRecipients]=useState("");
 const [receiptIssuerProfile,setReceiptIssuerProfile]=useState({display_name:"",signature_storage_path:null,role:""});
 const [depositProofFiles,setDepositProofFiles]=useState([]),[depositProofId,setDepositProofId]=useState("");
 useEffect(()=>{let cancelled=false;if(!supabase||!user?.id)return;supabase.from("dv_accounting_user_profiles").select("display_name,signature_storage_path,role").eq("user_id",user.id).maybeSingle().then(({data})=>{if(cancelled||!data)return;setReceiptIssuerProfile({display_name:data.display_name||"",signature_storage_path:data.signature_storage_path||null,role:String(data.role||"").toUpperCase()})});return()=>{cancelled=true}},[user?.id]);
 const isAdmin=adminMode;
 useEffect(()=>{
  if(!supabase||(!selected&&!newListing))return;
  let active=true;
  (async()=>{
   const {data:company}=await supabase.from("dv_accounting_companies").select("id").limit(1).maybeSingle();
   if(!active||!company?.id)return;
   setCompanyId(company.id);
   const {data:settings}=await supabase.from("dv_accounting_settings").select("key,value").eq("company_id",company.id).in("key",["TRADE_DOCUMENT_TYPES","TRADE_DOCUMENT_REQUIREMENTS_BY_SIDE","LISTING_DOCUMENT_REQUIREMENTS"]);
   if(!active)return;
   const map=Object.fromEntries((settings||[]).map(x=>[x.key,x.value]));
   const master=Array.isArray(map.TRADE_DOCUMENT_TYPES)?map.TRADE_DOCUMENT_TYPES.filter(x=>Array.isArray(x)&&x.length>=2).map(([code,label])=>({code:String(code),label:String(label)})):[];
   const listingRules=map.TRADE_DOCUMENT_REQUIREMENTS_BY_SIDE?.LISTING;
   const hasListingRules=!!listingRules&&typeof listingRules==="object"&&!Array.isArray(listingRules);
   const legacy=Array.isArray(map.LISTING_DOCUMENT_REQUIREMENTS)?map.LISTING_DOCUMENT_REQUIREMENTS:[];
   const configuredTypes=Array.isArray(listingRules?.types)?listingRules.types:[];
   const required=Array.isArray(listingRules?.required)?listingRules.required:configuredTypes;
   const types=[...new Set([...configuredTypes,...required].map(code=>String(code).trim()).filter(Boolean))];
   const normalizeCode=code=>String(code??"").trim().toUpperCase();
   const configured=types.map(code=>{const normalizedCode=normalizeCode(code);const found=master.find(x=>normalizeCode(x.code)===normalizedCode)||legacy.find(x=>normalizeCode(x.code)===normalizedCode)||{code:normalizedCode,label:normalizedCode};return {...found,code:normalizedCode,label:normalizedCode==="OTHER"?"Other Supporting Documents":found.label};}).filter(x=>x.code);
   if(!configured.some(x=>x.code==="RECO_INFORMATION_GUIDE"))configured.push({...recoGuide});
   else configured.forEach(x=>{if(x.code==="RECO_INFORMATION_GUIDE"){x.label="RECO Information Guide";x.required=true}});
   if(hasListingRules){
    const withOther=configured.some(x=>x.code==="OTHER")?configured:[...configured,{code:"OTHER",label:"Other Supporting Documents"}];
    setRequirements(withOther.map(x=>({...x,label:x.code==="OTHER"?"Other Supporting Documents":x.label,required:x.code==="OTHER"?false:x.code==="RECO_INFORMATION_GUIDE"||required.some(code=>normalizeCode(code)===normalizeCode(x.code))})));
   }else if(legacy.length){
    const withOther=legacy.filter(x=>x&&x.code&&x.label).map(x=>({code:normalizeCode(x.code),label:normalizeCode(x.code)==="OTHER"?"Other Supporting Documents":String(x.label),required:normalizeCode(x.code)==="RECO_INFORMATION_GUIDE"?true:x.required!==false}));
    if(!withOther.some(x=>x.code==="RECO_INFORMATION_GUIDE"))withOther.push({...recoGuide});
    if(!withOther.some(x=>x.code==="LISTING_CANCELLATION"))withOther.push({code:"LISTING_CANCELLATION",label:"Listing Cancellation Agreement",required:false});
    if(!withOther.some(x=>x.code==="OTHER"))withOther.push({code:"OTHER",label:"Other Supporting Documents",required:false});
    setRequirements(withOther);
   }else setRequirements(defaults);
  })().catch(error=>{if(active)setError("Could not load listing document settings: "+(error?.message||"Unknown error"))});
  return()=>{active=false};
 },[selected?.id,newListing]);
 const [requirementExceptions,setRequirementExceptions]=useState([]);
 const localDraftKey=`dv-listing-unsaved-draft:${user?.id||"unknown"}:${isAdmin?"staff":"agent"}:${agentId||"assigned"}`;
 const [draftRestored,setDraftRestored]=useState(false);
 useEffect(()=>{
  try{
   const raw=window.localStorage.getItem(localDraftKey);
   if(raw){
    const draft=JSON.parse(raw);
    if(draft&&draft.form&&typeof draft.form==="object"){
     setForm({...blank,...draft.form});
     setAssignedAgentId(draft.assignedAgentId||"");
     setAdditionalAgentIds(Array.isArray(draft.additionalAgentIds)?draft.additionalAgentIds:[]);
     setNewListing(true);
     setActiveTab("PROPERTY");
     setMessage("Restored your unsaved listing draft from this browser. Click Save Draft to store it permanently.");
    }
   }
  }catch(e){console.warn("Could not restore unsaved listing draft",e)}
  finally{setDraftRestored(true)}
 },[localDraftKey]);
 useEffect(()=>{
  if(!draftRestored)return;
  try{
   if(newListing&&!selected){
    window.localStorage.setItem(localDraftKey,JSON.stringify({form,assignedAgentId,additionalAgentIds,savedAt:new Date().toISOString()}));
   }else if(selected?.id){
    window.localStorage.removeItem(localDraftKey);
   }
  }catch(e){console.warn("Could not persist unsaved listing draft",e)}
 },[draftRestored,localDraftKey,form,assignedAgentId,additionalAgentIds,newListing,selected]);
 const load=useCallback(async(background=false)=>{
  if(!supabase){setLoading(false);return}
  if(!background){setLoading(true);setError("");}
   let agentRows=listDirectoryCache.current?.agents||[];
   let directoryPromise=null;
   if(!listDirectoryCache.current){
    directoryPromise=Promise.all([
     supabase.from("dv_accounting_agents").select("id,first_name,last_name,name,email,agent_number,branch_id,active"),
     supabase.from("dv_accounting_branches").select("id,name,branch_code")
    ]).then(([agentResult,branchResult])=>{
     if(agentResult.error)setError("Could not load agents: "+agentResult.error.message);else{agentRows=(agentResult.data||[]).filter(a=>a.active!==false).sort((a,b)=>String(a.last_name||"").localeCompare(String(b.last_name||"")));setAgents(agentRows)}
     if(branchResult.error)console.warn("Could not load listing branches:",branchResult.error.message);else setBranches(branchResult.data||[]);
     listDirectoryCache.current={agents:agentRows};
     return agentRows;
    }).catch(error=>{setError("Could not load listing directories: "+(error?.message||String(error)));return agentRows;});
   }
  let q=supabase.from("dv_accounting_listing_submissions").select("id,company_id,agent_id,additional_agent_ids,property_address,unit_number,city,province,postal_code,mls_number,exclusive_listing,status,status_before_cancellation,listing_type,property_type,property_classification,asking_price,listing_start_date,listing_expiry_date,notes,admin_notes,seller_name,seller_phone,seller_email,seller_mailing_address,additional_sellers,seller_details,created_at,updated_at").order("created_at",{ascending:false});if(isAdmin){const term=debouncedListingSearch.trim().replace(/[,%()]/g," ").replace(/\\/g," ").slice(0,80);if(term){if(directoryPromise)agentRows=await directoryPromise;const pattern="%"+term+"%";const matchingAgentIds=agentRows.filter(a=>[a.first_name,a.last_name,a.full_name,a.email,a.agent_number].filter(Boolean).join(" ").toLowerCase().includes(term.toLowerCase())).map(a=>a.id).filter(Boolean);const clauses=["property_address.ilike."+pattern,"city.ilike."+pattern,"postal_code.ilike."+pattern,"mls_number.ilike."+pattern,"status.ilike."+pattern];if(matchingAgentIds.length)clauses.push("agent_id.in.("+matchingAgentIds.join(",")+")");q=q.or(clauses.join(","));}}
  if(!isAdmin)q=q.eq("agent_id",agentId);if(isAdmin)q=q.range(listingPage*50,listingPage*50+50);
  const {data,error:e}=await q;if(isAdmin)setListingHasNext((data||[]).length>50);
  if(e){setError("Could not load listing submissions: "+e.message);}else{
   const listings=isAdmin?(data||[]).slice(0,50):(data||[]);
   setRows(listings);
   setLoading(false);
   const ids=listings.map(x=>x.id).filter(Boolean);
   if(ids.length){
    const{data:linkedTransactions,error:transactionError}=await supabase.from("dv_accounting_transactions").select("id,listing_id,transaction_number,sale_price,created_at").in("listing_id",ids).order("created_at",{ascending:false});
    if(!transactionError){const transactionByListing={};for(const tx of linkedTransactions||[]){const current=transactionByListing[tx.listing_id],isTrade=!String(tx.transaction_number||"").startsWith("LST-"),currentIsTrade=current&&!String(current.transaction_number||"").startsWith("LST-");if(!current||(isTrade&&!currentIsTrade))transactionByListing[tx.listing_id]=tx}setRows(listings.map(row=>({...row,sold_price:transactionByListing[row.id]?.sale_price??null,linked_transaction_number:transactionByListing[row.id]?.transaction_number||null})))}
   }
  }
  if(directoryPromise)directoryPromise.then(()=>{});
  setLoading(false);
 },[isAdmin,agentId,listingPage,debouncedListingSearch]);
 useEffect(()=>{load()},[load]);useAutoRefresh(()=>load(true));
 useEffect(()=>{
  if(requirements.length&&!requirements.some(r=>r.code===uploadType))setUploadType(requirements[0].code);
  if(requirements.length&&!requirements.some(r=>r.code===selectedRequirementCode))setSelectedRequirementCode(requirements[0].code);
 },[requirements,uploadType,selectedRequirementCode]);
 const loadDocs=useCallback(async(id)=>{if(!id){setDocs([]);setRequirementExceptions([]);return []}const [{data,error:e},{data:exceptions,error:exceptionError}]=await Promise.all([supabase.from("dv_accounting_listing_documents").select("*").eq("listing_id",id).order("created_at"),supabase.from("dv_accounting_document_requirement_exceptions").select("*").eq("submission_type","LISTING").eq("submission_id",id)]);if(e){setError(e.message);return []}if(exceptionError){setError("Could not load document requirement exceptions: "+exceptionError.message);setRequirementExceptions([])}else setRequirementExceptions(exceptions||[]);const loaded=data||[];setDocs(loaded);return loaded},[]);
 function startNew(){setIsEditing(true);setActiveTab("PROPERTY");setSelectedRequirementCode(requirements[0]?.code||"LISTING_AGREEMENT");setPreviewDocument(null);setPreviewUrl("");setSelected(null);setForm({...blank});setDocs([]);setNewListing(true);setFileBatch([]);setAssignedAgentId("");setAdditionalAgentIds([]);setAdditionalAgentSearch("");setMessage("");setError("");setMlsNumber("");setExclusiveListing(false);setAdminNotes("");setChangeRequests([]);setRequestText("")}
 async function openListing(row){setIsEditing(false);setActiveTab("PROPERTY");setSelectedRequirementCode(requirements[0]?.code||"LISTING_AGREEMENT");setPreviewDocument(null);setPreviewUrl("");setSelected(row);setForm({...blank,...row,...splitStreetAddress(row.property_address,row.street_number,row.street_name)});setAssignedAgentId(row.agent_id||"");setAdditionalAgentIds(Array.isArray(row.additional_agent_ids)?row.additional_agent_ids.filter(id=>id!==row.agent_id):[]);setNewListing(false);setMlsNumber(row.mls_number||"");setExclusiveListing(row.exclusive_listing===true);setAdminNotes(row.admin_notes||"");setRequestText("");setMessage("");setError("");await loadDocs(row.id);try{const {data:allTradeRows,error:tradeError}=await supabase.from("dv_accounting_agent_trade_submissions").select("payload,created_at,listing_id").order("created_at",{ascending:false}).limit(500);if(tradeError)throw tradeError;const normalizeSellerAddress=value=>String(value||"").toLowerCase().replace(/\b(street|avenue|road|drive|crescent|boulevard|court|place|circle|terrace|highway|parkway)\b/g,word=>({street:"st",avenue:"ave",road:"rd",drive:"dr",crescent:"cres",boulevard:"blvd",court:"ct",place:"pl",circle:"cir",terrace:"ter",highway:"hwy",parkway:"pkwy"}[word]||word)).replace(/[^a-z0-9]/g,"");const rowStreet=splitStreetAddress(row.property_address,row.street_number,row.street_name);const linkedRows=(allTradeRows||[]).filter(item=>item.listing_id===row.id);const addressRows=(allTradeRows||[]).filter(item=>{const p=item.payload||{};const street=normalizeSellerAddress([p.street_number,p.street_name].filter(Boolean).join(" "));const listingStreet=normalizeSellerAddress([rowStreet.street_number,rowStreet.street_name].filter(Boolean).join(" "));const listingUnit=normalizeSellerAddress(row.unit_number||"");const tradeUnit=normalizeSellerAddress(p.unit_number||"");const unitMatches=!listingUnit||!tradeUnit||listingUnit===tradeUnit;return street&&listingStreet&&street===listingStreet&&unitMatches&&String(p.city||"").trim().toLowerCase()===String(row.city||"").trim().toLowerCase()});const candidateRows=[...linkedRows,...addressRows.filter(item=>!linkedRows.some(linked=>linked.id===item.id))];const tradeRow=candidateRows.find(item=>Array.isArray(item.payload?.sellers)&&item.payload.sellers.length)||candidateRows.find(item=>String(item.payload?.seller_name||"").trim())||null;const payload=tradeRow?.payload||{};const tradeSellers=Array.isArray(payload.sellers)?payload.sellers:[];const {data:transactionRows,error:transactionError}=await supabase.from("dv_accounting_transactions").select("client_name,side,created_at").eq("listing_id",row.id).order("created_at",{ascending:false}).limit(20);if(transactionError)throw transactionError;const sellerTransaction=(transactionRows||[]).find(item=>["SELLER","LANDLORD"].includes(String(item.side||"").toUpperCase())&&String(item.client_name||"").trim());const transactionSellerNames=String(sellerTransaction?.client_name||"").split(/[;/]/).map(name=>name.trim()).filter(Boolean);const useTransactionFallback=!tradeSellers.length&&!String(payload.seller_name||"").trim()&&!String(row.seller_name||"").trim()&&transactionSellerNames.length>0;const recoveredSellers=useTransactionFallback?transactionSellerNames.map(name=>({name})):tradeSellers;setForm(current=>{const currentSellerDetails=current.seller_details&&Object.keys(current.seller_details).length?current.seller_details:null;const rowSellerDetails=row.seller_details&&Object.keys(row.seller_details).length?row.seller_details:null;const primarySource=currentSellerDetails||rowSellerDetails||recoveredSellers[0]||{};const legacyPrimary=String(current.seller_name||row.seller_name||payload.seller_name||"").split(/[;/]/).map(x=>x.trim()).filter(Boolean);const primary=sellerToForm(primarySource,legacyPrimary[0]||"");const storedExtras=Array.isArray(current.additional_sellers)&&current.additional_sellers.length?current.additional_sellers:(Array.isArray(row.additional_sellers)?row.additional_sellers:[]);const candidates=[...storedExtras,...recoveredSellers.slice(1),...legacyPrimary.slice(1).map(name=>({name}))].map(item=>{const mapped=sellerToForm(item);return {...mapped,name:sellerFullName(mapped),phone:item.phone||mapped.phone,email:item.email||mapped.email,mailing_address:item.mailing_address||mapped.mailing_address}});const extras=uniqueSellers(candidates).filter(item=>item.name.toLowerCase().replace(/[^a-z0-9]/g,"")!==sellerFullName(primary).toLowerCase().replace(/[^a-z0-9]/g,""));return {...current,...{seller_type:primary.seller_type,seller_first_name:primary.first_name,seller_last_name:primary.last_name,seller_company_name:primary.company_name,seller_representative_first_name:primary.representative_first_name,seller_representative_last_name:primary.representative_last_name,seller_name:sellerFullName(primary),seller_phone:current.seller_phone||payload.seller_phone||primary.phone||"",seller_email:current.seller_email||payload.seller_email||primary.email||"",seller_mailing_address:current.seller_mailing_address||payload.seller_address||primary.mailing_address||"",additional_sellers:extras}}})}catch(tradeError){console.warn("Could not load seller details from linked trade submission:",tradeError)}const {data,error:e}=await supabase.from("dv_accounting_listing_change_requests").select("*").eq("listing_id",row.id).order("created_at",{ascending:false});if(e)setError("Could not load change requests: "+e.message);else setChangeRequests(data||[])}
  useEffect(()=>{if(!initialSubmissionId){initialReviewOpened.current="";return}if(loading||initialReviewOpened.current===String(initialSubmissionId))return;let cancelled=false;const openRequestedListing=async()=>{let row=rows.find(item=>String(item.id)===String(initialSubmissionId));if(!row){const {data,error:e}=await supabase.from("dv_accounting_listing_submissions").select("*").eq("id",initialSubmissionId).maybeSingle();if(e)throw e;row=data||null}if(cancelled)return;if(!row){initialReviewOpened.current=String(initialSubmissionId);setError("This listing could not be found or your account does not have permission to view it.");return}initialReviewOpened.current=String(initialSubmissionId);setListingView("ALL");if(!rows.some(item=>String(item.id)===String(row.id)))setRows(current=>[row,...current]);await openListing(row);if(!cancelled)onSubmissionOpened?.()};openRequestedListing().catch(error=>{if(!cancelled)setError(error?.message||"Could not open the listing.")});return()=>{cancelled=true}},[initialSubmissionId,loading,rows]);
 async function saveDraft(submit=false,regularSave=false){
  const targetAgentId=isAdmin?(assignedAgentId||selected?.agent_id):agentId;
  if(!targetAgentId){setError(isAdmin?"Select the agent this listing belongs to.":"Your login is not linked to an active agent profile.");return null}
  const propertyAddress=formatStreetAddress(form.street_number,form.street_name)||String(form.property_address||"").trim();if(!propertyAddress||!String(form.city||"").trim()){setError("Street number/name and city are required.");return null}
  if(submit&&!selected?.id){setError("Save the listing draft first, upload the paperwork, then submit it for review.");return null}
  if(submit){const missing=requirements.filter(r=>r.required&&!docs.some(d=>d.document_type===r.code));if(missing.length&&!submissionReason.trim()){setMissingRequiredDocuments(missing.map(x=>x.label));setError("Some required documents are missing. Enter a reason to submit this listing for review anyway.");return null}if(missing.length&&submissionReason.trim().length<5){setError("Please provide a little more detail for the missing-document reason.");return null}}
  setBusy(true);setError("");setMessage("");
  try{
   if(!supabase)throw new Error("Database connection is unavailable. Refresh the page and sign in again.");
   let resolvedCompanyId=companyId;if(!resolvedCompanyId){const {data:companyRow,error:companyLookupError}=await supabase.from("dv_accounting_companies").select("id").limit(1).maybeSingle();if(companyLookupError)throw new Error("Could not identify the brokerage company: "+companyLookupError.message);resolvedCompanyId=companyRow?.id||null;if(resolvedCompanyId)setCompanyId(resolvedCompanyId)}
   const primarySeller={seller_type:form.seller_type||"INDIVIDUAL",first_name:String(form.seller_first_name||"").trim(),last_name:String(form.seller_last_name||"").trim(),company_name:String(form.seller_company_name||"").trim(),representative_first_name:String(form.seller_representative_first_name||"").trim(),representative_last_name:String(form.seller_representative_last_name||"").trim(),phone:String(form.seller_phone||"").trim(),email:String(form.seller_email||"").trim(),mailing_address:String(form.seller_mailing_address||"").trim()};primarySeller.name=sellerFullName(primarySeller);const normalizedAdditional=uniqueSellers((Array.isArray(form.additional_sellers)?form.additional_sellers:[]).map(x=>({...x,name:sellerFullName(x)}))).filter(x=>x.name.toLowerCase().replace(/[^a-z0-9]/g,"")!==primarySeller.name.toLowerCase().replace(/[^a-z0-9]/g,""));const payload={property_address:propertyAddress,seller_name:primarySeller.name,seller_details:primarySeller,seller_phone:primarySeller.phone,seller_email:primarySeller.email,seller_mailing_address:primarySeller.mailing_address,additional_sellers:normalizedAdditional,additional_agent_ids:isAdmin?[...new Set([targetAgentId,...additionalAgentIds].filter(Boolean))]:[...new Set([agentId,...additionalAgentIds].filter(Boolean))],unit_number:form.unit_number||"",city:String(form.city).trim(),province:form.province||"ON",postal_code:form.postal_code||"",property_classification:form.property_classification||"RESIDENTIAL",property_type:form.property_type||"RESIDENTIAL",listing_type:form.listing_type||"SALE",asking_price:form.asking_price?Number(form.asking_price):null,listing_start_date:form.listing_start_date||null,listing_expiry_date:form.listing_expiry_date||null,notes:[form.notes||"",submit&&submissionReason.trim()?`Submission exception — missing required documents: ${missingRequiredDocuments.join(", ")||requirements.filter(r=>r.required&&!docs.some(d=>d.document_type===r.code)).map(x=>x.label).join(", ")}. Reason: ${submissionReason.trim()}`:""].filter(Boolean).join("\n\n"),status:submit?"SUBMITTED":(regularSave?(selected?.status||"DRAFT"):(selected?.status==="NEEDS_CHANGES"?"NEEDS_CHANGES":"DRAFT")),updated_at:new Date().toISOString()};
   let result;
   if(selected?.id)result=await supabase.from("dv_accounting_listing_submissions").update({...payload,...(isAdmin?{agent_id:targetAgentId}:{})}).eq("id",selected.id).select().single();
   else result=await supabase.from("dv_accounting_listing_submissions").insert([{...payload,agent_id:targetAgentId,company_id:resolvedCompanyId,created_by:user?.id||null}]).select().single();
   if(result.error)throw new Error("Could not save listing: "+result.error.message);
   const saved=result.data;
   // A listing is the source of truth for its property address. Keep linked trade
   // submissions and accounting transactions in sync whenever the listing is corrected.
   const addressParts=splitStreetAddress(saved.property_address,saved.street_number||form.street_number,saved.street_name||form.street_name);
   const streetAddress=[addressParts.street_number,addressParts.street_name].filter(Boolean).join(" ")||String(saved.property_address||"").trim();
   const transactionAddress=[streetAddress,saved.unit_number?"Unit "+saved.unit_number:""].filter(Boolean).join(" ");
   const tradeAddress=[streetAddress,saved.unit_number?"Unit "+saved.unit_number:"",saved.city,saved.province||"ON",saved.postal_code].filter(Boolean).join(", ");
   const addressPatch={street_number:addressParts.street_number||null,street_name:addressParts.street_name||null,unit_number:saved.unit_number||null,city:saved.city||null,province:saved.province||"ON",postal_code:saved.postal_code||null};
   let addressSyncWarning="";
   try{
    const {data:linkedTrades,error:tradeReadError}=await supabase.from("dv_accounting_agent_trade_submissions").select("id,payload").eq("listing_id",saved.id);
    if(tradeReadError)throw new Error("Could not read linked trade submissions: "+tradeReadError.message);
    for(const trade of linkedTrades||[]){
     const nextPayload={...(trade.payload||{}),...addressPatch,property_address:tradeAddress};
     const {error:tradeUpdateError}=await supabase.from("dv_accounting_agent_trade_submissions").update({payload:nextPayload,updated_at:new Date().toISOString()}).eq("id",trade.id);
     if(tradeUpdateError)throw new Error("Trade submission "+trade.id+": "+tradeUpdateError.message);
    }
    const {error:transactionUpdateError}=await supabase.from("dv_accounting_transactions").update({property_address:transactionAddress,...addressPatch}).eq("listing_id",saved.id);
    if(transactionUpdateError)throw new Error("Could not update linked transactions: "+transactionUpdateError.message);
   }catch(syncError){
    addressSyncWarning=" Listing saved, but linked trade/transaction address sync needs attention: "+(syncError?.message||String(syncError));
    console.warn("Listing address synchronization failed:",syncError);
   }
   setSelected(saved);setIsEditing(false);setAssignedAgentId(saved.agent_id||targetAgentId);setAdditionalAgentIds(Array.isArray(saved.additional_agent_ids)?saved.additional_agent_ids.filter(id=>id!==saved.agent_id):[]);setForm({...blank,...saved,...splitStreetAddress(saved.property_address,saved.street_number,saved.street_name),seller_type:primarySeller.seller_type,seller_first_name:primarySeller.first_name,seller_last_name:primarySeller.last_name,seller_company_name:primarySeller.company_name,seller_representative_first_name:primarySeller.representative_first_name,seller_representative_last_name:primarySeller.representative_last_name,seller_name:primarySeller.name,seller_phone:primarySeller.phone,seller_email:primarySeller.email,seller_mailing_address:primarySeller.mailing_address,additional_sellers:normalizedAdditional});setNewListing(false);
   try{window.localStorage.removeItem(localDraftKey)}catch{}
   setMessage((submit?(missingRequiredDocuments.length?"Listing submitted for admin review with your missing-document explanation.":"Listing paperwork submitted for admin review."):(regularSave?"Listing saved.":"Listing draft saved."))+addressSyncWarning);if(submit){setSubmissionReason("");setMissingRequiredDocuments([])}
   if(submit && String(selected?.status||"").toUpperCase() !== "SUBMITTED"){
    supabase.functions.invoke("admin-review-notify",{body:{type:"LISTING",submissionId:saved.id}})
     .then(({error:notifyError})=>{if(notifyError)console.warn("Listing review notification failed:",notifyError.message)})
     .catch(notifyError=>console.warn("Listing review notification failed:",notifyError?.message||notifyError));
   }
   await load();
   await loadDocs(saved.id);
   return saved;
  }catch(e){
   setError(e?.message||"Could not save the listing. Please try again.");
   return null;
  }finally{setBusy(false)}
 }
 async function prepareSplitPreview(){
  if(!fileBatch.length){setError("Choose one or more files first.");return}
  const pdfs=fileBatch.filter(f=>f.type==="application/pdf"||/\.pdf$/i.test(f.name));
  if(!pdfs.length){setError("Auto-splitting works with PDF files. Turn it off to upload other file types normally.");return}
  setSplitting(true);setError("");setMessage("");setSplitPreview(null);
  try{
   const prepared=[];
   for(const file of fileBatch){
    if(!(file.type==="application/pdf"||/\.pdf$/i.test(file.name))){prepared.push({file,document_type:uploadType,document_name:file.name,pages:"Original file",needsReview:false});continue}
    const bytes=await file.arrayBuffer();
    const loaded=await PDFDocument.load(bytes);
    let pageTypes=[];
    try{
     const pdf=await pdfjsLib.getDocument({data:bytes.slice(0)}).promise;
     for(let pageNo=1;pageNo<=pdf.numPages;pageNo++){
      const page=await pdf.getPage(pageNo);const content=await page.getTextContent();
      const text=content.items.map(item=>item.str||"").join(" ").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
      let best={code:uploadType,score:0};
      for(const req of requirements){
       const label=String(req.label||"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
       const code=String(req.code||"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
       let score=0;
       if(label&&text.includes(label))score+=10;
       if(code&&text.includes(code))score+=8;
       const tokens=[...new Set((label+" "+code).split(/\s+/).filter(w=>w.length>3&&!["document","listing","other","supporting","information"].includes(w)))];
       for(const token of tokens)if(text.includes(token))score+=1;
       if(score>best.score)best={code:req.code,score};
      }
      pageTypes.push({pageNo,code:best.code,score:best.score});
     }
    }catch(readError){
     // Scanned/image-only PDFs may not have extractable text or the PDF.js worker may be unavailable.
     // Still split the PDF into individual pages so the user can assign each page manually.
     pageTypes=Array.from({length:loaded.getPageCount()},(_,i)=>({pageNo:i+1,code:uploadType,score:0,forceSeparate:true}));
    }
    const groups=[];
    for(const item of pageTypes){
     const last=groups[groups.length-1];
     if(last&&last.code===item.code&&!item.forceSeparate&&!last.forceSeparate){last.pages.push(item.pageNo);last.lowConfidence=last.lowConfidence||item.score<2}
     else groups.push({code:item.code,pages:[item.pageNo],lowConfidence:item.score<2,forceSeparate:!!item.forceSeparate});
    }
    const base=file.name.replace(/\.pdf$/i,"");
    for(const group of groups){
     const output=await PDFDocument.create();
     const copied=await output.copyPages(loaded,group.pages.map(p=>p-1));copied.forEach(p=>output.addPage(p));
     const blob=new Blob([await output.save()],{type:"application/pdf"});
     const label=requirements.find(r=>r.code===group.code)?.label||group.code;
     prepared.push({file:new File([blob],base+" - "+label+" - pages "+group.pages.join(",")+".pdf",{type:"application/pdf"}),sourceFile:file,totalPages:loaded.getPageCount(),startPage:Math.min(...group.pages),endPage:Math.max(...group.pages),document_type:group.code,document_name:base+" - "+label+" - pages "+group.pages.join(",")+".pdf",pages:group.pages.join(", "),needsReview:group.lowConfidence});
    }
   }
   if(!prepared.length)throw new Error("No documents were produced from the selected files.");
   setSplitPreview(prepared);
   setMessage("Split preview ready. Review document types, then click Upload reviewed documents. Scanned pages are separated individually for manual classification.");
  }catch(e){setError("Could not split this PDF: "+(e?.message||String(e)));}
  finally{setSplitting(false)}
 }
 async function uploadFiles(){
  if((!selected?.id&&!newListing)||(!fileBatch.length&&!splitPreview?.length)){setError("Select one or more files first.");return}
  if(!user?.id){setError("Your login session is missing. Sign in again before uploading files.");return}
  let listing=selected;
  if(!listing?.id){listing=await saveDraft(false);if(!listing?.id)return}
  if(autoSplit&&!splitPreview&&fileBatch.some(f=>f.type==="application/pdf"||/\.pdf$/i.test(f.name))){await prepareSplitPreview();return}
  setBusy(true);setError("");setMessage("");
  const uploadQueue=splitPreview?.length?splitPreview:fileBatch.map((file,i)=>{const customName=uploadType==="OTHER"?String(fileNameDrafts[i]||"").trim():"";const ext=(file.name.match(/\.[^.]+$/)||[])[0]||"";const displayName=customName?( /\.[^.]+$/.test(customName)?customName:customName+ext):file.name;return {file,document_type:uploadType,document_name:displayName};});
  let count=0;
  try{
   if(!supabase)throw new Error("The database connection is unavailable. Please refresh and sign in again.");
   for(const item of uploadQueue){
    let f=item.file;
    let documentType=item.document_type||uploadType;
    let documentName=item.document_name||f.name;
    if(item.sourceFile&&Number.isFinite(Number(item.startPage))&&Number.isFinite(Number(item.endPage))){
     const start=Math.floor(Number(item.startPage)),end=Math.floor(Number(item.endPage));
     if(start<1||end<start||end>item.totalPages)throw new Error("Invalid page range for "+documentName+". Choose pages between 1 and "+item.totalPages+".");
     const source=await PDFDocument.load(await item.sourceFile.arrayBuffer());
     const output=await PDFDocument.create();
     const copied=await output.copyPages(source,Array.from({length:end-start+1},(_,i)=>start-1+i));copied.forEach(p=>output.addPage(p));
     const base=item.sourceFile.name.replace(/\.pdf$/i,"");
     const typeLabel=requirements.find(r=>r.code===documentType)?.label||documentType;
     const customSupportingName=documentType==="OTHER"?String(item.document_name||"").trim():"";
     documentName=customSupportingName?( /\.pdf$/i.test(customSupportingName)?customSupportingName:customSupportingName+".pdf"):base+" - "+typeLabel+" - pages "+start+"-"+end+".pdf";
     f=new File([await output.save()],documentName,{type:"application/pdf"});
    }
    const safe=f.name.replace(/[^a-zA-Z0-9._-]/g,"_");
    const path="listings/"+listing.id+"/"+String(user.id)+"/"+Date.now()+"-"+count+"-"+safe;
    const {error:upError}=await supabase.storage.from("dv-trade-documents").upload(path,f,{upsert:false,contentType:f.type||"application/octet-stream"});
    if(upError)throw new Error("Storage upload failed for "+f.name+": "+upError.message);
    const {data,error:e}=await supabase.from("dv_accounting_listing_documents").insert([{listing_id:listing.id,document_type:documentType,document_name:documentName,storage_path:path,mime_type:f.type||null,file_size:f.size,uploaded_by:user.id}]).select().single();
    if(e){await supabase.storage.from("dv-trade-documents").remove([path]);throw new Error("File uploaded but could not register "+f.name+": "+e.message);}
    count++;setDocs(old=>[...old,data]);
   }
   setFileBatch([]);setFileNameDrafts([]);setSplitPreview(null);setMessage(count+" listing document(s) uploaded successfully.");
  }catch(e){setError(e?.message||"Upload failed. Please try again.");}
  finally{setBusy(false);await loadDocs(listing.id);}
 }
 async function saveDocumentName(doc){
  const name=String(documentNameDraft||"").trim();
  if(!name){setError("Enter a name for this document.");return}
  if(!doc?.id)return;
  setBusy(true);setError("");setMessage("");
  const {data,error:e}=await supabase.from("dv_accounting_listing_documents").update({document_name:name}).eq("id",doc.id).select().single();
  if(e){setError("Could not rename document: "+e.message);setBusy(false);return}
  setDocs(old=>old.map(d=>d.id===doc.id?data:d));
  if(previewDocument?.id===doc.id)setPreviewDocument(data);
  setRenamingDocumentId(null);setDocumentNameDraft("");setMessage("Document name updated.");setBusy(false);
 }
 async function syncListingCancellationState(listingId){
   if(!listingId)throw new Error("Missing listing reference for cancellation status update.");
   const [{data:listing,error:listingError},{data:listingDocs,error:documentsError}]=await Promise.all([
    supabase.from("dv_accounting_listing_submissions").select("*").eq("id",listingId).single(),
    supabase.from("dv_accounting_listing_documents").select("id,document_type,document_name,review_status").eq("listing_id",listingId)
   ]);
   if(listingError)throw new Error("Could not load listing cancellation state: "+listingError.message);
   if(documentsError)throw new Error("Could not verify listing cancellation documents: "+documentsError.message);
   const isCancellationDocument=doc=>{
    const type=String(doc.document_type||"").trim().toUpperCase();
    const requirement=requirements.find(item=>String(item.code||"").trim().toUpperCase()===type);
    return /CANCEL(LATION|LED|LING)/i.test(type)||/CANCEL(LATION|LED|LING)/i.test(String(requirement?.label||""))||/CANCEL(LATION|LED|LING)/i.test(String(doc.document_name||""));
   };
   const hasApprovedCancellation=(listingDocs||[]).some(doc=>isCancellationDocument(doc)&&String(doc.review_status||"PENDING").toUpperCase()==="APPROVED");
   const currentStatus=String(listing.status||"").toUpperCase();
   const cancellationNote="Listing cancelled after admin approval of the seller-signed listing cancellation document.";
   let patch=null;
   if(hasApprovedCancellation&&currentStatus!=="CANCELLED"){
    patch={status:"CANCELLED",status_before_cancellation:currentStatus||null,admin_notes:[String(listing.admin_notes||"").trim(),cancellationNote].filter(Boolean).join("\n"),reviewed_by:user?.id||null,reviewed_at:new Date().toISOString(),updated_at:new Date().toISOString()};
   }else if(!hasApprovedCancellation&&currentStatus==="CANCELLED"){
    const restoreStatus=String(listing.status_before_cancellation||((listing.mls_number||listing.published_at)?"PUBLISHED":"APPROVED")).toUpperCase();
    const remainingNotes=String(listing.admin_notes||"").split("\n").filter(line=>line.trim()!==cancellationNote).join("\n").trim();
    patch={status:restoreStatus,status_before_cancellation:null,admin_notes:remainingNotes,reviewed_by:user?.id||null,reviewed_at:new Date().toISOString(),updated_at:new Date().toISOString()};
   }
   if(!patch)return listing;
   const {data:updatedListing,error:updateError}=await supabase.from("dv_accounting_listing_submissions").update(patch).eq("id",listingId).select("*").single();
   if(updateError)throw new Error("Could not synchronize listing cancellation status: "+updateError.message);
   setRows(old=>old.map(row=>row.id===updatedListing.id?{...row,...updatedListing}:row));
   if(selected?.id===updatedListing.id){setSelected(updatedListing);setForm({...blank,...updatedListing,...splitStreetAddress(updatedListing.property_address,updatedListing.street_number,updatedListing.street_name)});}
   return updatedListing;
  }
  async function setDocumentReviewStatus(doc,status){
   if(!isAdmin||!doc?.id)return;
   setBusy(true);setError("");setMessage("");
   try{
    const {data,error:e}=await supabase.from("dv_accounting_listing_documents").update({review_status:status,reviewed_by:user?.id||null,reviewed_at:new Date().toISOString()}).eq("id",doc.id).select().single();
    if(e)throw new Error("Could not update document review status: "+e.message);
    setDocs(old=>old.map(item=>item.id===doc.id?data:item));
    if(previewDocument?.id===doc.id)setPreviewDocument(data);
    const listingId=data.listing_id||selected?.id;
    if(listingId){
     const listing=await syncListingCancellationState(listingId);
     const isCancellation=/CANCEL(LATION|LED|LING)/i.test(String(data.document_type||""))||/CANCEL(LATION|LED|LING)/i.test(String(data.document_name||""));
     if(isCancellation&&String(listing.status||"").toUpperCase()==="CANCELLED")setMessage("Cancellation document approved. The listing is now CANCELLED.");
     else if(isCancellation)setMessage("Cancellation document is no longer approved. The listing status has been restored if no other approved cancellation document remains.");
     else setMessage(status==="APPROVED"?"Document approved.":status==="PENDING"?"Document marked pending.":"Document marked not approved.");
    }else setMessage(status==="APPROVED"?"Document approved.":status==="PENDING"?"Document marked pending.":"Document marked not approved.");
   }catch(error){setError(error?.message||"Could not update document review status.");}
   finally{setBusy(false);}
  }
  async function saveListingReviewNote(doc,note){
  if(!isAdmin||!doc?.id)return;
  const {data,error:e}=await supabase.from("dv_accounting_listing_documents").update({review_notes:String(note||"").trim()}).eq("id",doc.id).select().single();
  if(e){setError("Could not save the review note: "+e.message);return}
  setDocs(old=>old.map(d=>d.id===doc.id?data:d));
  if(previewDocument?.id===doc.id)setPreviewDocument(data);
  setMessage("Review note saved.");
 }
 async function setListingRequirementException(documentType,waived){
  if(!isAdmin||!selected?.id||!user?.id||!documentType)return;
  const reason=waived?String(window.prompt("Explain why this required document is not applicable to this listing. This reason will be saved for the audit trail (minimum 10 characters):")||"").trim():"";
  if(waived&&reason.length<10){setError("A reason of at least 10 characters is required to waive a document requirement.");return}
  setBusy(true);setError("");setMessage("");
  try{
   if(waived){const {error:e}=await supabase.from("dv_accounting_document_requirement_exceptions").upsert({submission_type:"LISTING",submission_id:selected.id,document_type:documentType,reason,created_by:user.id,updated_at:new Date().toISOString()},{onConflict:"submission_type,submission_id,document_type"});if(e)throw e;}
   else{const {error:e}=await supabase.from("dv_accounting_document_requirement_exceptions").delete().eq("submission_type","LISTING").eq("submission_id",selected.id).eq("document_type",documentType);if(e)throw e;}
   const {data,error:e}=await supabase.from("dv_accounting_document_requirement_exceptions").select("*").eq("submission_type","LISTING").eq("submission_id",selected.id);if(e)throw e;
   setRequirementExceptions(data||[]);setMessage(waived?"Listing document requirement exception saved.":"Listing document requirement restored.");
  }catch(e){setError("Could not update the listing requirement exception: "+(e?.message||String(e)));}
  finally{setBusy(false)}
 }
 async function setListingDocumentException(doc,waived){
  if(!isAdmin||!doc?.id||!user?.id)return;
  const reason=waived?String(window.prompt("Explain why this specific document requirement is being waived. This reason will be saved for the audit trail (minimum 10 characters):")||"").trim():"";
  if(waived&&reason.length<10){setError("A reason of at least 10 characters is required to waive a document requirement.");return}
  setBusy(true);setError("");setMessage("");
  const values=waived?{requirement_waived:true,waiver_reason:reason,waived_by:user.id,waived_at:new Date().toISOString()}:{requirement_waived:false,waiver_reason:null,waived_by:null,waived_at:null};
  const {data,error:e}=await supabase.from("dv_accounting_listing_documents").update(values).eq("id",doc.id).select().single();
  if(e){setError("Could not save the document exception: "+e.message);setBusy(false);return}
  setDocs(old=>old.map(d=>d.id===doc.id?data:d));if(previewDocument?.id===doc.id)setPreviewDocument(data);
  setMessage(waived?"Document requirement exception saved with an audit reason.":"Document exception removed.");setBusy(false);
 }
 async function completeListingReview(){
  if(!isAdmin||!selected?.id)return;
  setBusy(true);setError("");setMessage("");
  try{
   const {data,error:e}=await supabase.functions.invoke("agent-document-review-batch-notify",{body:{type:"LISTING",submissionId:selected.id}});
   if(e)throw e;
   if(data?.error)throw new Error(data.error);
   setMessage("Review completed. Email: "+(data?.outcomes?.find(x=>x.channel==="EMAIL")?.status||"—")+", SMS: "+(data?.outcomes?.find(x=>x.channel==="SMS")?.status||"—")+".");
  }catch(e){setError(e?.message||"Could not complete the document review.");}
  finally{setBusy(false);}
 }
 async function clearListingAdminAttention(){
  if(!isAdmin||!selected?.id||busy)return;
  const currentStatus=String(selected.status||"").toUpperCase();
  if(!String(selected.admin_notes||"").trim()&&currentStatus!=="APPROVED_WITH_CHANGES"){
   setMessage("There is no outstanding admin attention flag on this listing.");return;
  }
  if(!window.confirm("Clear the admin attention warning for this listing? This will clear the current admin review note. The listing's MLS publication status will be preserved."))return;
  setBusy(true);setError("");setMessage("");
  const nextStatus=currentStatus==="APPROVED_WITH_CHANGES"?"APPROVED":selected.status;
  const {data,error:e}=await supabase.from("dv_accounting_listing_submissions").update({
   status:nextStatus,admin_notes:"",reviewed_by:user?.id||null,reviewed_at:new Date().toISOString(),updated_at:new Date().toISOString()
  }).eq("id",selected.id).select().single();
  if(e){setError("Could not clear the admin attention warning: "+e.message);setBusy(false);return}
  setSelected(data);
  setRows(old=>old.map(row=>row.id===data.id?{...row,...data}:row));
  setAdminNotes("");
  setForm(old=>({...old,...data}));
  setMessage("Admin attention cleared. The listing status and MLS number have been preserved.");
  setBusy(false);
 }
 async function adminUpdate(status){
  if(!selected?.id)return;
  // Administrator approval is an explicit compliance decision. Missing documents remain visible as missing; they do not block an authorized admin from approving the listing.
  if(status==="PUBLISHED"&&!exclusiveListing&&!String(mlsNumber||"").trim()){setError("Enter the MLS number after the listing has been entered into REALM MLS, or mark this as an exclusive listing.");return}
  if(status==="APPROVED_WITH_CHANGES"&&!String(adminNotes||"").trim()){setError("Add the minor changes required in Review notes before approving with minor changes.");return}
  if(status==="PUBLISHED"&&!selected?.status?.match(/APPROVED|PUBLISHED/)){setError("Approve the paperwork before marking the listing published.");return}
  setBusy(true);setError("");setMessage("");
  const {data,error:e}=await supabase.from("dv_accounting_listing_submissions").update({status,mls_number:status==="PUBLISHED"?(exclusiveListing?null:mlsNumber.trim()):(selected.mls_number||null),exclusive_listing:status==="PUBLISHED"?!!exclusiveListing:!!selected.exclusive_listing,listing_start_date:form.listing_start_date||selected.listing_start_date||null,listing_expiry_date:form.listing_expiry_date||selected.listing_expiry_date||null,admin_notes:adminNotes,reviewed_by:user?.id||null,reviewed_at:new Date().toISOString(),published_at:status==="PUBLISHED"?new Date().toISOString():selected.published_at||null,updated_at:new Date().toISOString()}).eq("id",selected.id).select().single();
  if(e){setError("Could not update listing: "+e.message);setBusy(false);return}
  setSelected(data);setForm({...blank,...data,...splitStreetAddress(data.property_address,data.street_number,data.street_name),listing_start_date:String(data.listing_start_date||form.listing_start_date||selected.listing_start_date||"").slice(0,10),listing_expiry_date:String(data.listing_expiry_date||form.listing_expiry_date||selected.listing_expiry_date||"").slice(0,10)});setMlsNumber(data.mls_number||"");setExclusiveListing(data.exclusive_listing===true);setMessage(status==="NEEDS_CHANGES"?"Changes requested; the agent can update the paperwork and resubmit.":status==="APPROVED"?"Paperwork approved. This listing is now assigned to the admin team to enter into REALM MLS. After REALM assigns the MLS number, enter it below and mark the listing Published.":status==="APPROVED_WITH_CHANGES"?"Paperwork approved with minor changes noted. The listing may proceed to REALM MLS; complete the noted corrections as required." :data.exclusive_listing?"Listing marked as published as an exclusive listing.":"Listing marked as published with MLS number "+data.mls_number+".");
  await load();setBusy(false);
 }
 async function openDocument(d){setError("");setSelectedRequirementCode(d.document_type);const {data,error:e}=await supabase.storage.from("dv-trade-documents").createSignedUrl(d.storage_path,3600);if(e){setError("Could not preview document: "+e.message);return}setPreviewDocument(d);setPreviewUrl(data.signedUrl);setActiveTab("DOCUMENTS")}
 async function openReceiveDeposit(){
  if(!isAdmin||!selected?.id)return;
  setDepositError("");setDepositReceipt(null);
  setDepositForm({amount:"",date:new Date().toISOString().slice(0,10),received_from:"",payment_type:"CHEQUE",reference_number:"",trust_bank_account_id:""});
  const {data,error:e}=await supabase.from("dv_accounting_bank_accounts").select("id,name,company_id,account_type,active,account_number_last4").eq("active",true).eq("account_type","REAL_ESTATE_TRUST").order("name");
  if(e){setDepositError("Could not load Real Estate Trust accounts: "+e.message);setDepositBanks([])}else setDepositBanks(data||[]);
  setDepositOpen(true);
 }
 async function editExistingDeposit(item){setDepositError("");setDepositReceipt(null);setDepositEditMode(true);setDepositEditingId(item.id);setDepositAttachment(null);setDepositRemoveExistingAttachment(false);setDepositForm({amount:String(item.amount??""),date:item.deposit_date||item.created_at?.slice(0,10)||new Date().toISOString().slice(0,10),received_from:item.received_from||"",payment_type:item.payment_type||"CHEQUE",reference_number:item.reference_number||"",trust_bank_account_id:item.trust_bank_account_id||""});const {data,error:e}=await supabase.from("dv_accounting_bank_accounts").select("id,name,company_id,account_type,active,account_number_last4").eq("active",true).eq("account_type","REAL_ESTATE_TRUST").order("name");if(e){setDepositError("Could not load trust accounts: "+e.message);return}setDepositBanks(data||[]);setDepositOpen(true)}
  async function saveDepositCorrection(){
   if(!depositEditingId||depositSaving)return;
   const amount=Number(depositForm.amount);
   if(!Number.isFinite(amount)||amount<=0||!depositForm.received_from.trim()||!depositForm.date||!depositForm.trust_bank_account_id){setDepositError("Complete amount, date, payer, and trust account.");return}
   setDepositSaving(true);setDepositError("");
   try{
    const item=depositHistory.find(x=>x.id===depositEditingId);
    if(!item)throw new Error("Receipt not found. Refresh deposit history and try again.");
    const bank=depositBanks.find(x=>x.id===depositForm.trust_bank_account_id);
    if(!bank)throw new Error("Select a valid trust account.");
    const financialChange=Number(item.amount)!==amount||item.deposit_date!==depositForm.date||item.trust_bank_account_id!==bank.id;
    const patch={deposit_date:depositForm.date,received_from:depositForm.received_from.trim(),amount,trust_bank_account_id:bank.id,payment_type:depositForm.payment_type,reference_number:depositForm.reference_number.trim()||null};
    if(depositRemoveExistingAttachment&&item.receipt_attachment_path){patch.receipt_attachment_path=null;patch.receipt_attachment_name=null;patch.receipt_attachment_mime_type=null}
    if(depositAttachment){
     const safe=depositAttachment.name.replace(/[^a-zA-Z0-9._-]/g,"_");
     const path="listings/"+item.transaction_id+"/listing-deposit-receipts/"+Date.now()+"-"+safe;
     const {error:upErr}=await supabase.storage.from("dv-trade-documents").upload(path,depositAttachment,{upsert:false,contentType:depositAttachment.type||"application/octet-stream"});
     if(upErr)throw new Error("Could not upload the supporting receipt: "+upErr.message);
     patch.receipt_attachment_path=path;patch.receipt_attachment_name=depositAttachment.name;patch.receipt_attachment_mime_type=depositAttachment.type||null;
    }
    if(item.posted&&financialChange){
     if(item.approval_status!=="REJECTED")throw new Error("Only a rejected receipt can have its posted amount, date, or trust account corrected. Reject the receipt first.");
     const {data,error}=await supabase.rpc("dv_accounting_correct_rejected_listing_deposit",{p_trust_transaction_id:item.trust_transaction_id||item.id,p_amount:amount,p_ledger_date:depositForm.date,p_bank_account_id:bank.id,p_client_name:depositForm.received_from.trim(),p_reference:depositForm.reference_number.trim()||null,p_payment_type:depositForm.payment_type});
     if(error)throw new Error(error.message);
     if(data?.error)throw new Error(data.error);
    }else{
     const {data:updatedTrustRows,error:e}=await supabase.from("dv_accounting_transaction_trust").update(patch).eq("transaction_id",item.transaction_id).eq("amount",item.amount).eq("deposit_date",item.deposit_date).eq("received_from",item.received_from).select("id");
     if(e)throw new Error("Could not update the deposit receipt: "+e.message);
     if(!updatedTrustRows?.length)throw new Error("No matching listing trust receipt record was updated. Refresh Deposit History and try again.");
    }
    if(depositRemoveExistingAttachment&&item.receipt_attachment_path){const{error:removeErr}=await supabase.storage.from("dv-trade-documents").remove([item.receipt_attachment_path]);if(removeErr)setDepositError("Receipt details saved, but the previous attachment could not be deleted: "+removeErr.message)}
    setMessage(item.posted&&financialChange?"Rejected deposit corrected in the trust ledger. Receipt returned to Pending Approval.":"Receipt details updated.");
    setDepositOpen(false);setDepositEditMode(false);setDepositEditingId(null);setDepositAttachment(null);setDepositRemoveExistingAttachment(false);
    await loadDepositHistory(selected.id);
   }catch(err){setDepositError(err?.message||String(err))}
   finally{setDepositSaving(false)}
  }
  async function recordListingDeposit(){
  if(depositSaving||!selected?.id)return;
  const amount=Number(depositForm.amount);
  if(!Number.isFinite(amount)||amount<=0){setDepositError("Enter a deposit amount greater than $0.");return}
  if(!depositForm.received_from.trim()){setDepositError("Enter the name of the person or party who paid the deposit.");return}
  if(!depositForm.date){setDepositError("Choose the date the deposit was received.");return}
  if(!depositForm.trust_bank_account_id){setDepositError("Select the Real Estate Trust bank account that received the funds.");return}
  setDepositSaving(true);setDepositError("");
  try{
   const bank=depositBanks.find(x=>x.id===depositForm.trust_bank_account_id);
   if(!bank||bank.active!==true||bank.account_type!=="REAL_ESTATE_TRUST")throw new Error("Select an active Real Estate Trust account.");
   let resolvedCompanyId=bank.company_id||companyId||"";
   if(!resolvedCompanyId){const {data:company,error:companyError}=await supabase.from("dv_accounting_companies").select("id").limit(1).maybeSingle();if(companyError)throw companyError;resolvedCompanyId=company?.id||""}
   if(!resolvedCompanyId)throw new Error("Create a company in Settings before recording a trust deposit.");
   const {data:existingRows,error:existingError}=await supabase.from("dv_accounting_transactions").select("*").eq("listing_id",selected.id).order("created_at",{ascending:false});
   if(existingError)throw new Error("RLS diagnostic: reading existing listing transactions failed. "+existingError.message);
   let transaction=(existingRows||[]).find(x=>!["DFT","RETURNED"].includes(String(x.status||"").toUpperCase()));
   const street=splitStreetAddress(selected.property_address,selected.street_number,selected.street_name);
   const normalizeAddress=value=>String(value||"").toUpperCase().replace(/[^A-Z0-9]/g,"");
   const listingAddressKey=normalizeAddress(selected.property_address||[street.street_number,street.street_name].filter(Boolean).join(" "));
   const listingAgentId=selected.agent_id||assignedAgentId||null;
   // If the trade exists but its listing_id was never saved, match a unique, complete draft trade
   // for the same agent, address and asking price before creating a second transaction.
   if(listingAddressKey&&listingAgentId){
    const {data:candidates,error:candidateError}=await supabase.from("dv_accounting_transactions").select("*").eq("agent_id",listingAgentId).eq("status","DRAFT").order("created_at",{ascending:false}).limit(100);
    if(candidateError)throw new Error("Could not check for an existing trade for this listing. "+candidateError.message);
    const matchingCandidates=(candidates||[]).filter(x=>{
     const addressKey=normalizeAddress(x.property_address);
     const sameAddress=addressKey.startsWith(listingAddressKey)||listingAddressKey.startsWith(addressKey);
     const samePrice=Number(selected.asking_price||0)<=0||Number(x.sale_price||0)===Number(selected.asking_price||0);
     const looksLikeRealTrade=Boolean(String(x.mls_number||"").trim())||Number(x.gross_commission||0)>0;
     const listingLinkAvailable=!x.listing_id||x.listing_id===selected.id;
     return listingLinkAvailable&&sameAddress&&samePrice&&looksLikeRealTrade;
    });
    if(matchingCandidates.length===1){
     const candidate=matchingCandidates[0];
     const currentLooksLikeStub=transaction&&!String(transaction.mls_number||"").trim()&&Number(transaction.gross_commission||0)===0;
     if(!transaction||currentLooksLikeStub){transaction={...candidate,_recoveredFromListingMatch:true};}
    }else if(matchingCandidates.length>1&&!transaction){
     throw new Error("More than one existing draft trade matches this listing. No new transaction was created. Ask the administrator to link the correct trade first.");
    }
   }
   if(transaction&&["FINALIZED","CLOSED","PAID"].includes(String(transaction.status||"").toUpperCase()))throw new Error("The linked transaction is locked. Contact an administrator to record a deposit against a finalized or closed transaction.");
   if(!transaction){
    const {data:allocatedTradeNumber,error:tradeNumberError}=await supabase.rpc("dv_accounting_next_trade_number");if(tradeNumberError)throw new Error("Could not reserve the trade number for this listing deposit: "+tradeNumberError.message);const tradeNo=String(allocatedTradeNumber||"").trim();if(!/^TR\d{6}\d+$/.test(tradeNo))throw new Error("The trade-number service returned an invalid number. No deposit was recorded; please retry.");
    const txPayload={company_id:resolvedCompanyId,transaction_number:tradeNo,transaction_date:depositForm.date,entry_date:depositForm.date,property_address:[street.street_number,street.street_name].filter(Boolean).join(" ")||(selected.property_address||"Address pending"),street_number:street.street_number||null,street_name:street.street_name||null,unit_number:selected.unit_number||null,city:selected.city||null,province:selected.province||"ON",postal_code:selected.postal_code||null,mls_number:selected.mls_number||null,listing_id:selected.id,client_name:depositForm.received_from.trim(),side:String(selected.listing_type||"SALE").toUpperCase()==="LEASE"?"LANDLORD":"SELLER",transaction_type:String(selected.listing_type||"SALE").toUpperCase()==="LEASE"?"LEASE":"BUY_SELL",market_segment:String(selected.property_classification||selected.property_type||"RESIDENTIAL").toUpperCase()==="COMMERCIAL"?"COMMERCIAL":"RESIDENTIAL",sale_price:Number(selected.asking_price||0),gross_commission:0,hst_amount:0,agent_commission:0,deposit_amount:amount,trust_account_type:"REAL_ESTATE_TRUST",trust_bank_account_id:bank.id,status:"DRAFT",is_own_listing:true,agent_id:selected.agent_id||assignedAgentId||null};
    const {data:created,error:createError}=await supabase.from("dv_accounting_transactions").insert([txPayload]).select("*").single();
    if(createError)throw new Error("RLS diagnostic: insert into dv_accounting_transactions failed. Super Admin should bypass permission checks; check active Supabase session/role resolution and table policies. Details: "+createError.message);
    transaction=created;
   }else{
    const transactionPatch={company_id:transaction.company_id||resolvedCompanyId,deposit_amount:amount,trust_account_type:"REAL_ESTATE_TRUST",trust_bank_account_id:bank.id,client_name:transaction.client_name||depositForm.received_from.trim()};
    if(transaction._recoveredFromListingMatch)transactionPatch.listing_id=selected.id;
    const {error:updateError}=await supabase.from("dv_accounting_transactions").update(transactionPatch).eq("id",transaction.id);
    if(updateError)throw new Error("Could not update the linked transaction: "+updateError.message);
   }
   const receiptReference=depositForm.reference_number.trim();
   if(receiptReference){const {data:matchingReceipts,error:matchingReceiptError}=await supabase.from("dv_accounting_trust_transactions").select("id").eq("transaction_id",transaction.id).eq("trust_account_type","REAL_ESTATE_TRUST").eq("direction","DEPOSIT").eq("status","POSTED").eq("bank_account_id",bank.id).eq("ledger_date",depositForm.date).eq("amount",amount).eq("reference",receiptReference).limit(1);if(matchingReceiptError)throw matchingReceiptError;if(matchingReceipts?.length)throw new Error("A deposit with this same reference, date, amount, and trust account is already recorded. Check the existing receipt or use the correct reference for this deposit.");}
   const selectedProof=depositProofFiles.find(file=>file.id===depositProofId)||null;
   let receiptAttachment=selectedProof?{path:selectedProof.storage_path,name:selectedProof.file_name,mime:selectedProof.mime_type||null}:null;
   if(depositAttachment){
    const safe=depositAttachment.name.replace(/[^a-zA-Z0-9._-]/g,"_");
    const path="listings/"+transaction.id+"/listing-deposit-receipts/"+Date.now()+"-"+safe;
    const {error:uploadError}=await supabase.storage.from("dv-trade-documents").upload(path,depositAttachment,{upsert:false,contentType:depositAttachment.type||"application/octet-stream"});
    if(uploadError)throw new Error("The deposit was not posted because the supporting receipt could not be uploaded: "+uploadError.message);
    receiptAttachment={path,name:depositAttachment.name,mime:depositAttachment.type||null};
   }
   const trustPayload={transaction_id:transaction.id,we_hold_deposit:"YES",held_by:"Dream Valley Realty Inc.",received:"YES",deposit_date:depositForm.date,received_from:depositForm.received_from.trim(),amount,trust_bank_account_id:bank.id,earns_interest:"NO",payment_type:depositForm.payment_type,reference_number:depositForm.reference_number.trim()||null,...(receiptAttachment?{receipt_attachment_path:receiptAttachment.path,receipt_attachment_name:receiptAttachment.name,receipt_attachment_mime_type:receiptAttachment.mime}:{})};
   const {data:trustRows,error:trustFindError}=await supabase.from("dv_accounting_transaction_trust").select("id").eq("transaction_id",transaction.id).limit(1);
   if(trustFindError)throw trustFindError;
   if(trustRows?.length){const {error:trustUpdateError}=await supabase.from("dv_accounting_transaction_trust").update(trustPayload).eq("id",trustRows[0].id);if(trustUpdateError)throw new Error("RLS diagnostic: update on dv_accounting_transaction_trust failed. Details: "+trustUpdateError.message)}
   else{const {error:trustInsertError}=await supabase.from("dv_accounting_transaction_trust").insert([trustPayload]);if(trustInsertError)throw new Error("RLS diagnostic: insert into dv_accounting_transaction_trust failed. Details: "+trustInsertError.message)}
   const {error:postError}=await supabase.rpc("dv_accounting_post_trust_transaction",{p_company_id:resolvedCompanyId,p_bank_account_id:bank.id,p_transaction_id:transaction.id,p_ledger_date:depositForm.date,p_trust_account_type:"REAL_ESTATE_TRUST",p_direction:"DEPOSIT",p_client_name:depositForm.received_from.trim(),p_matter:transaction.transaction_number||transaction.property_address,p_description:"Deposit received for listing "+(transaction.transaction_number||transaction.id),p_amount:amount,p_reference:receiptReference||null});
   if(postError)throw new Error("The transaction and deposit details were saved, but posting to the Real Estate Trust ledger failed. Check Banking → Reconcile permission. Do not issue a receipt until resolved. Details: "+postError.message);
   if(!user?.id)throw new Error("Your signed-in account could not be confirmed. The trust deposit was posted, but no receipt was issued.");
   const {data:postedRows,error:postedRowsError}=await supabase.from("dv_accounting_trust_transactions").select("id,reference").eq("transaction_id",transaction.id).eq("bank_account_id",bank.id).eq("direction","DEPOSIT").eq("trust_account_type","REAL_ESTATE_TRUST").eq("status","POSTED").eq("ledger_date",depositForm.date).eq("amount",amount).order("created_at",{ascending:false}).limit(20);
   if(postedRowsError)throw postedRowsError;
   const posted=(postedRows||[]).find(row=>(row.reference||null)===(receiptReference||null));
   if(!posted)throw new Error("The trust deposit was posted, but its ledger receipt could not be found. No receipt was issued. Refresh deposit history and contact an administrator.");
   const {data:issuerProfile,error:issuerProfileError}=await supabase.from("dv_accounting_user_profiles").select("display_name,signature_storage_path").eq("user_id",user.id).maybeSingle();
   if(issuerProfileError)throw new Error("Could not load the signed-in issuer profile: "+issuerProfileError.message);
   const issuerName=String(issuerProfile?.display_name||user?.user_metadata?.display_name||user?.user_metadata?.full_name||user?.email||"").trim();
   if(!issuerName)throw new Error("The signed-in user name is missing from their profile. Update the profile before issuing a deposit receipt.");
   const issuerSignaturePath=issuerProfile?.signature_storage_path||null;
   const {data:issuance,error:issuanceError}=await supabase.from("dv_accounting_deposit_receipt_issuances").insert({trust_transaction_id:posted.id,transaction_id:transaction.id,issued_by:user.id,issuer_name:issuerName,issuer_signature_path:issuerSignaturePath}).select("id,issued_by,issuer_name,issuer_signature_path,issued_at").single();
   if(issuanceError)throw new Error("The deposit was posted, but its receipt issuer record could not be saved. Do not record the deposit again. Ask an administrator to review. Details: "+issuanceError.message);
   let adminSmsWarning="";
   try{
    const {data:notifyData,error:notifyError}=await supabase.functions.invoke("admin-review-notify",{body:{type:"DEPOSIT_RECEIPT",submissionId:posted.id}});
    if(notifyError||notifyData?.error)adminSmsWarning=" The receipt is pending approval, but the admin SMS alert could not be confirmed: "+(notifyData?.error||notifyError?.message||"Unknown notification error");
    else if((notifyData?.outcomes||[]).some(x=>x.status==="FAILED"||x.status==="LOG_FAILED"))adminSmsWarning=" The receipt is pending approval, but at least one admin SMS could not be sent.";
   }catch(notifyError){adminSmsWarning=" The receipt is pending approval, but the admin SMS alert could not be confirmed.";}

   let issuerSignatureUrl="";if(issuance.issuer_signature_path){const{data:signatureData}=await supabase.storage.from("dv-user-signatures").createSignedUrl(issuance.issuer_signature_path,3600);issuerSignatureUrl=signatureData?.signedUrl||""}
   const receipt={transaction_id:transaction.id,transaction_number:transaction.transaction_number||"—",property_address:[selected.property_address,selected.unit_number?"Unit "+selected.unit_number:"",selected.city,selected.province,selected.postal_code].filter(Boolean).join(", "),received_from:depositForm.received_from.trim(),date:depositForm.date,payment_type:depositForm.payment_type,reference_number:depositForm.reference_number.trim(),amount,bank_name:bank.name,receipt_number:"DR-"+String(transaction.transaction_number||transaction.id).replace(/[^A-Za-z0-9-]/g,""),issuer_name:issuance.issuer_name,issuer_signature_path:issuance.issuer_signature_path,issuer_signature_url:issuerSignatureUrl,issued_at:issuance.issued_at,approval_status:issuance.approval_status||"PENDING"};
   setDepositReceipt(receipt);setMessage("Deposit posted to Real Estate Trust. The receipt is now pending Admin approval. Admin SMS notification was requested."+adminSmsWarning);
   await load(true);
  }catch(err){setDepositError(err?.message||String(err))}
  finally{setDepositSaving(false)}
 }
 async function reviewListingDepositReceipt(item, action){
   let rejectionReason="";
   if(action==="reject_deposit_receipt"){
    rejectionReason=window.prompt("Reason for rejecting this deposit receipt:");
    if(rejectionReason===null)return;
    if(!rejectionReason.trim()){setDepositError("Enter a reason for rejecting the receipt.");return}
   }
   setDepositError("");setMessage("");
   try{
    const {data,error}=await supabase.functions.invoke("trust-account-information",{body:{action,trustTransactionId:item.trust_transaction_id||item.id,rejectionReason}});
    if(error)throw error;if(data?.error)throw new Error(data.error);
    setMessage(data?.message||"Receipt review completed.");
    if(selected?.id)await loadDepositHistory(selected.id);
   }catch(err){setDepositError(err?.message||"Could not update the receipt approval status.")}
  }
function openDepositReceiptEmail(item){
    if(!["ADMIN","SUPERADMIN","MANAGER","STAFF"].includes(receiptIssuerProfile.role)){setDepositError("Only authorized brokerage staff can email deposit receipts.");return}
    const listingAgentIds=[selected?.agent_id,...(Array.isArray(selected?.additional_agent_ids)?selected.additional_agent_ids:[])].filter(Boolean).map(String);
    const listingAgents=agents.filter(a=>listingAgentIds.includes(String(a.id))&&String(a.email||"").trim());
    setDepositEmailAgentIds(listingAgents.map(a=>String(a.id)));
    setDepositEmailExtraRecipients("");
    setDepositError("");setMessage("");setDepositEmailDialog(item);
   }
   async function emailListingDepositReceipt(){
   const selectedAgentEmails=agents.filter(a=>depositEmailAgentIds.includes(String(a.id))).map(a=>String(a.email||"").trim().toLowerCase()).filter(Boolean);
   const extraEmails=depositEmailExtraRecipients.split(/[;,\s]+/).map(value=>value.trim().toLowerCase()).filter(Boolean);
   const recipientEmails=[...new Set([...selectedAgentEmails,...extraEmails])];
   if(!recipientEmails.length||recipientEmails.length>20||recipientEmails.some(email=>!/^([^\s@]+)@([^\s@]+)\.[^\s@]+$/.test(email))){setDepositError("Enter between 1 and 20 valid email addresses, separated by commas or new lines.");return}
   setDepositEmailBusy(true);setDepositError("");setMessage("");
   try{
    const {data,error}=await supabase.functions.invoke("trust-account-information",{body:{action:"send_deposit_receipt",trustTransactionId:depositEmailDialog.trust_transaction_id||depositEmailDialog.id,recipientEmails}});
    if(error)throw error;if(data?.error)throw new Error(data.error);
    setMessage(data?.message||"Deposit receipt email request completed.");
    setDepositEmailDialog(false);setDepositEmailExtraRecipients("");setDepositEmailAgentIds([]);
    await loadDepositHistory(selected.id);
   }catch(err){
    let detail=err?.message||"Could not email the deposit receipt.";
    try{const response=err?.context;if(response&&typeof response.clone==="function"){const payload=await response.clone().json();if(payload?.error)detail=payload.error;else if(payload?.message)detail=payload.message}}catch{}
    setDepositError(detail);
   }finally{setDepositEmailBusy(false)}
  }
async function loadDepositHistory(listingId){
  if(!listingId||!supabase){setDepositHistory([]);setDepositEmailLogs([]);return}
  setDepositHistoryLoading(true);setDepositHistoryError("");
  try{
   const {data:txRows,error:txError}=await supabase.from("dv_accounting_transactions").select("*").eq("listing_id",listingId).order("created_at",{ascending:false});
   if(txError)throw txError;
   const transactions=txRows||[];
   if(!transactions.length){setDepositHistory([]);setDepositEmailLogs([]);return}
   const ids=transactions.map(t=>t.id).filter(Boolean);
   const [{data:trustRows,error:trustError},{data:bankRows,error:bankError},{data:ledgerRows,error:ledgerError},{data:issuanceRows,error:issuanceError},{data:emailRows,error:emailError}]=await Promise.all([
    supabase.from("dv_accounting_transaction_trust").select("*").in("transaction_id",ids),
    supabase.from("dv_accounting_bank_accounts").select("id,name,account_number_last4").eq("account_type","REAL_ESTATE_TRUST"),
    supabase.from("dv_accounting_trust_transactions").select("*").in("transaction_id",ids).eq("direction","DEPOSIT").eq("trust_account_type","REAL_ESTATE_TRUST").eq("status","POSTED").order("ledger_date",{ascending:false}).order("created_at",{ascending:false}),
    supabase.from("dv_accounting_deposit_receipt_issuances").select("trust_transaction_id,issued_by,issuer_name,issuer_signature_path,issued_at,approval_status,approved_by,approved_at,rejection_reason").in("transaction_id",ids),
    supabase.from("dv_accounting_email_log").select("id,transaction_id,trust_transaction_id,recipient_email,subject,status,error_message,sent_by_email,sent_at,created_at,attachment_name").eq("document_type","DEPOSIT_RECEIPT").in("transaction_id",ids).order("created_at",{ascending:false})
   ]);
   if(trustError)throw trustError;if(bankError)throw bankError;if(ledgerError)throw ledgerError;if(issuanceError)throw issuanceError;if(emailError)throw emailError;
   setDepositEmailLogs(emailRows||[]);
   const txById=new Map(transactions.map(t=>[t.id,t]));
   const trustByTransaction=new Map((trustRows||[]).map(t=>[t.transaction_id,t]));
   const bankById=new Map((bankRows||[]).map(b=>[b.id,b]));
   const issuanceByTrustTransaction=new Map((issuanceRows||[]).map(row=>[row.trust_transaction_id,row]));
   // Build history from each posted ledger receipt, not one trust-details row per transaction.
   // A single property/trade may have several legitimate deposits.
   const history=(ledgerRows||[]).map(ledger=>{
    const tx=txById.get(ledger.transaction_id);if(!tx)return null;
    const trust=trustByTransaction.get(tx.id)||{};
    const bank=bankById.get(ledger.bank_account_id||trust.trust_bank_account_id||tx.trust_bank_account_id);
    const ledgerDate=String(ledger.ledger_date||ledger.created_at||"").slice(0,10);
    const amount=Number(ledger.amount||0);
    const receiptMeta=(trustRows||[]).find(row=>row.transaction_id===tx.id&&Number(row.amount||0)===amount&&String(row.deposit_date||row.created_at||"").slice(0,10)===ledgerDate&&String(row.received_from||"").trim().toLowerCase()===String(ledger.client_name||"").trim().toLowerCase())||trust;
    const issuance=issuanceByTrustTransaction.get(ledger.id)||{};
    return {...receiptMeta,...issuance,id:ledger.id,trust_transaction_id:ledger.id,ledger_transaction_id:tx.id,transaction_id:tx.id,transaction_number:tx.transaction_number||"—",property_address:[tx.property_address,tx.unit_number?"Unit "+tx.unit_number:"",tx.city,tx.province,tx.postal_code].filter(Boolean).join(", "),received_from:ledger.client_name||receiptMeta.received_from||"—",deposit_date:ledgerDate,created_at:ledger.created_at||receiptMeta.created_at,amount,reference_number:ledger.reference||receiptMeta.reference_number||"",payment_type:receiptMeta.payment_type||"—",trust_bank_account_id:ledger.bank_account_id||receiptMeta.trust_bank_account_id||tx.trust_bank_account_id,bank_name:bank?.name||"—",receipt_number:"DR-"+String(tx.transaction_number||tx.id).replace(/[^A-Za-z0-9-]/g,"")+( (ledgerRows||[]).filter(other=>other.transaction_id===tx.id).length>1?"-"+String(ledger.id).slice(0,6).toUpperCase():""),receipt_attachment_path:receiptMeta.receipt_attachment_path||null,receipt_attachment_name:receiptMeta.receipt_attachment_name||null,receipt_attachment_mime_type:receiptMeta.receipt_attachment_mime_type||null,posted:true};
   }).filter(Boolean);
   // Listing placeholder deposits may be mirrored to a later trade. Keep the trade receipt if both match.
   const signature=item=>[Number(item.amount||0).toFixed(2),String(item.deposit_date||item.created_at||"").slice(0,10),String(item.received_from||"").trim().toLowerCase(),String(item.reference_number||"").trim().toLowerCase()].join("|");
   const tradeDepositSignatures=new Set(history.filter(item=>!String(item.transaction_number||"").startsWith("LST-")).map(signature));
   setDepositHistory(history.filter(item=>!String(item.transaction_number||"").startsWith("LST-")||!tradeDepositSignatures.has(signature(item))));
  }catch(err){setDepositHistoryError(err?.message||"Could not load deposit history.");setDepositHistory([])}
  finally{setDepositHistoryLoading(false)}
 }
 useEffect(()=>{if(selected?.id)loadDepositHistory(selected.id);else{setDepositHistory([]);setDepositHistoryError("")}},[selected?.id]);
 async function openExistingDepositReceipt(item){
  setDepositError("");
  let attachmentUrl="";
  if(item.receipt_attachment_path){const{data,error}=await supabase.storage.from("dv-trade-documents").createSignedUrl(item.receipt_attachment_path,3600);if(error){setDepositError("Could not load receipt attachment: "+error.message)}else attachmentUrl=data?.signedUrl||""}
  let issuerSignatureUrl="";if(item.issuer_signature_path){const{data,error}=await supabase.storage.from("dv-user-signatures").createSignedUrl(item.issuer_signature_path,3600);if(error)setDepositError("Could not load issuer signature: "+error.message);else issuerSignatureUrl=data?.signedUrl||""}
  setDepositReceipt({transaction_id:item.transaction_id,transaction_number:item.transaction_number,property_address:item.property_address,received_from:item.received_from||"—",date:item.deposit_date||item.created_at?.slice(0,10)||"—",payment_type:item.payment_type||"—",reference_number:item.reference_number||"",amount:Number(item.amount||0),bank_name:item.bank_name||"—",receipt_number:item.receipt_number,attachment_url:attachmentUrl,attachment_name:item.receipt_attachment_name||"Supporting document",attachment_mime_type:item.receipt_attachment_mime_type||"",issuer_name:item.issuer_name||"",issuer_signature_url:issuerSignatureUrl,issued_at:item.issued_at||"",approval_status:item.approval_status||"PENDING",approved_at:item.approved_at||null,rejection_reason:item.rejection_reason||""});
  setDepositOpen(true);
 }
 function printListingDepositReceipt(){
  if(!depositReceipt)return;
  const pending=String(depositReceipt.approval_status||"PENDING").toUpperCase()==="PENDING";const canPrint=depositReceipt.approval_status==="APPROVED"||receiptIssuerProfile.role==="SUPERADMIN"||(pending&&canPrintPendingDepositReceipt);if(!canPrint){setDepositError(pending?"This receipt is pending Admin approval. Your role does not have permission to print it yet.":"Only approved deposit receipts can be printed.");return}
  const win=window.open("","_blank","width=900,height=750");
  if(!win){setDepositError("Please allow pop-ups to print the deposit receipt.");return}
  const esc=v=>String(v??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
  const r=depositReceipt;
  const pendingNotice=String(r.approval_status||"PENDING").toUpperCase()==="PENDING"?"<div class='pending-banner'><strong>PENDING ADMIN APPROVAL</strong><span>This is a preliminary receipt copy. It is not an Admin-approved official receipt.</span></div>":"";
  const issuerMarkup="<section class='issuer-block'><div class='issuer-label'>Issued by</div><div class='issuer-signature-wrap'>"+(r.issuer_signature_url?"<img class='issuer-signature' src='"+esc(r.issuer_signature_url)+"' alt='Signature of "+esc(r.issuer_name||"issuer")+"'/>":"")+"</div><strong>"+esc(r.issuer_name||"Issuer details unavailable")+"</strong><div class='issuer-role'>Authorized issuer"+(r.issued_at?" · "+esc(new Date(r.issued_at).toLocaleString("en-CA",{timeZone:"America/Toronto",year:"numeric",month:"2-digit",day:"2-digit",hour:"numeric",minute:"2-digit",second:"2-digit",hour12:true})):"")+"</div></section>";
  const html="<!doctype html><html><head><meta charset='utf-8'><title>Deposit Receipt "+esc(r.receipt_number)+"</title><style>@page{size:Letter portrait;margin:.55in}body{font-family:Arial,Helvetica,sans-serif;color:#14213d;font-size:13px;margin:0}.toolbar{position:sticky;top:0;display:flex;justify-content:center;gap:10px;padding:14px;background:#14213d;z-index:5}.toolbar button{border:0;border-radius:5px;padding:10px 16px;font-size:14px;font-weight:600;cursor:pointer}.print-btn{background:#9e8556;color:#fff}.close-btn{background:#fff;color:#14213d}.pending-banner{margin:12px 0;padding:10px 12px;border:2px solid #b54708;background:#fff7ed;color:#9a3412;display:flex;flex-direction:column;gap:3px}.pending-banner span{font-size:11px}.receipt{width:7.4in;max-width:100%;height:9.85in;box-sizing:border-box;overflow:hidden;margin:10px auto;padding:0 10px;display:flex;flex-direction:column}.header{border-bottom:2px solid #9e8556;padding-bottom:7px;margin-bottom:8px;flex:0 0 auto}h1{font-size:24px;margin:5px 0}.muted{color:#64748b}table{width:100%;border-collapse:collapse;margin-top:18px}td{padding:10px;border:1px solid #cbd5e1}td:first-child{font-weight:700;width:38%;background:#f8fafc}.amount{font-size:18px}.issuer-block{margin-top:24px;display:flex;flex-direction:column;align-items:flex-start;gap:3px}.issuer-label{font-weight:700}.issuer-signature-wrap{position:relative;width:240px;height:58px;border-bottom:1px solid #64748b;box-sizing:border-box}.issuer-signature{position:absolute;left:0;bottom:1px;display:block;max-width:240px;max-height:56px;object-fit:contain;object-position:left bottom}.issuer-role{font-size:11px;color:#64748b}.supporting-attachment{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;flex:0 0 4.15in;min-height:4.15in;width:100%;max-width:7.4in;max-height:4.15in;box-sizing:border-box;margin:8px auto 0;padding:5px 0 0!important;overflow:hidden;border-top:1px solid #9e8556}.receipt-attachment-image{display:block;width:auto;height:auto;max-width:100%;max-height:100%;object-fit:contain;object-position:center;position:static;transform:none;margin:auto}.receipt-attachment-image.portrait-source{width:auto;height:auto;max-width:100%;max-height:100%;object-fit:contain;object-position:center;position:static;transform:none;margin:auto}@media print{.toolbar{display:none}.receipt{margin:0 auto;padding:0;max-width:none;width:100%}.header{display:flex;align-items:center;gap:18px}.header img{flex:0 0 125px}.header h1{font-size:21px}table{margin-top:12px}td{padding:7px 9px}.receipt{width:7.4in;height:9.85in;max-width:100%;margin:0 auto;padding:0 8px;overflow:hidden;box-sizing:border-box;break-inside:avoid;page-break-inside:avoid}.supporting-attachment{page-break-before:auto;break-before:auto;position:relative;flex:0 0 4.15in;width:100%;height:4.15in;min-height:4.15in;max-width:100%;max-height:4.15in;box-sizing:border-box;margin:6px auto 0;padding:4px 0 0!important;border:0!important;border-top:1px solid #9e8556!important;overflow:hidden;display:flex;flex-direction:column;align-items:center;justify-content:center}.supporting-attachment h2,.supporting-attachment .attachment-name{display:none}.receipt-attachment-image{width:100%;height:100%;max-width:100%;max-height:100%;object-fit:contain;object-position:center;display:block;position:static;transform:none;margin:0}.receipt-attachment-image.portrait-source{width:auto;height:auto;max-width:100%;max-height:100%;position:static;transform:none;object-fit:contain;margin:auto}.receipt-attachment-frame{width:100%;height:2.2in;border:0}.attachment-open-link{display:none}}</style></head><body><div class='toolbar'><button class='print-btn' type='button' onclick='window.print()'>Print / Save as PDF</button><button class='close-btn' type='button' onclick='window.close()'>Close Preview</button></div><main class='receipt'><div class='header'><img src='"+window.location.origin+"/dv-logo.svg' alt='Dream Valley Realty logo' style='display:block;width:150px;height:auto;max-height:100px;object-fit:contain;margin-bottom:12px' onerror='this.style.display=&quot;none&quot;'><div style='font-size:16px;font-weight:700'>Dream Valley Realty Inc.</div><h1>Trust Deposit Receipt</h1><div class='muted'>Receipt for funds received into the Real Estate Trust account</div></div>"+pendingNotice+"<table><tr><td>Receipt Number</td><td>"+esc(r.receipt_number)+"</td></tr><tr><td>Transaction Number</td><td>"+esc(r.transaction_number)+"</td></tr><tr><td>Property</td><td>"+esc(r.property_address)+"</td></tr><tr><td>Received From</td><td>"+esc(r.received_from)+"</td></tr><tr><td>Date Received</td><td>"+esc(r.date)+"</td></tr><tr><td>Payment Method</td><td>"+esc(String(r.payment_type||"").replaceAll("_"," "))+"</td></tr><tr><td>Cheque / Reference</td><td>"+esc(r.reference_number||"—")+"</td></tr><tr><td>Real Estate Trust Account</td><td>"+esc(r.bank_name)+"</td></tr><tr><td>Deposit Amount</td><td class='amount'><b>"+esc(Number(r.amount).toLocaleString("en-CA",{style:"currency",currency:"CAD"}))+"</b></td></tr></table>"+issuerMarkup+(r.attachment_url?"<section class='supporting-attachment'><h2 style='font-size:18px'>Supporting Deposit Attachment</h2><p class='muted attachment-name'>"+esc(r.attachment_name)+"</p>"+(String(r.attachment_mime_type||'').startsWith('image/')?"<img src='"+esc(r.attachment_url)+"' alt='Supporting deposit attachment' class='receipt-attachment-image' onload='if(this.naturalWidth>this.naturalHeight)this.className=this.className+String.fromCharCode(32,112,111,114,116,114,97,105,116,45,115,111,117,114,99,101)'>":String(r.attachment_mime_type||'')==='application/pdf'?"<iframe src='"+esc(r.attachment_url)+"' title='Supporting deposit attachment' class='receipt-attachment-frame' style='width:100%;height:100%;max-height:100%;border:0'></iframe><p class='attachment-open-link'><a href='"+esc(r.attachment_url)+"'>Open supporting PDF</a></p>":"<p><a href='"+esc(r.attachment_url)+"'>Open supporting attachment</a></p>")+"</section>":"")+"</main></body></html>";
  win.document.open();win.document.write(html);win.document.close();win.focus();
 }
 function addressLabel(row){return [row?.property_address,row?.unit_number?"Unit "+row.unit_number:"",row?.city].filter(Boolean).join(", ")||"listing"}
 async function deleteDraftListing(row){
  if(isAdmin||!row?.id||String(row.status||"").toUpperCase()!=="DRAFT"||!supabase)return;
  const address=[row.property_address,row.unit_number?"Unit "+row.unit_number:"",row.city].filter(Boolean).join(", ")||"this draft listing";
  if(!window.confirm("Permanently delete "+address+"? This removes the draft listing and its uploaded listing documents. This cannot be undone."))return;
  setBusy(true);setError("");setMessage("");
  try{
   const{data:listingDocs,error:readError}=await supabase.from("dv_accounting_listing_documents").select("id,storage_path").eq("listing_id",row.id);
   if(readError)throw new Error("Could not check listing documents: "+readError.message);
   const paths=(listingDocs||[]).map(d=>d.storage_path).filter(Boolean);
   if(paths.length){const{error:storageError}=await supabase.storage.from("dv-trade-documents").remove(paths);if(storageError)throw new Error("Could not remove draft listing files. Listing was not deleted: "+storageError.message)}
   const{error:docsError}=await supabase.from("dv_accounting_listing_documents").delete().eq("listing_id",row.id);
   if(docsError)throw new Error("Could not remove the draft's document records: "+docsError.message);
   const{data:deletedRows,error:deleteError}=await supabase.from("dv_accounting_listing_submissions").delete().eq("id",row.id).eq("status","DRAFT").select("id");
   if(deleteError)throw new Error("Could not delete the draft listing: "+deleteError.message);
   if(!deletedRows||deletedRows.length!==1)throw new Error("The database did not confirm deletion. The draft may still exist or your account may not have permission to delete it. Refresh the list and check permissions.");
   setRows(old=>old.filter(item=>item.id!==row.id));
   if(selected?.id===row.id){setSelected(null);setNewListing(false);setDocs([]);setPreviewDocument(null);setPreviewUrl("");setFileBatch([])}
   setMessage("Draft listing deleted.");
   await load();
  }catch(e){setError(e?.message||"Could not delete the draft listing.")}
  finally{setBusy(false)}
 }
 async function deleteListingDocument(d){
   if(!canDeleteDocuments||!d?.id||!supabase)return;
   if(!window.confirm("Permanently delete this listing document? This cannot be undone. Confirm the file is not required for an active compliance or retention obligation."))return;
   setBusy(true);setError("");setMessage("");
   try{
    const{error:rowError}=await supabase.from("dv_accounting_listing_documents").delete().eq("id",d.id);
    if(rowError)throw new Error("Could not remove the document register entry: "+rowError.message);
    setDocs(old=>old.filter(x=>x.id!==d.id));
    if(previewDocument?.id===d.id){setPreviewDocument(null);setPreviewUrl("")}
    const listingId=d.listing_id||selected?.id;
    if(listingId)await syncListingCancellationState(listingId);
    const{error:storageError}=await supabase.storage.from("dv-trade-documents").remove([d.storage_path]);
    if(storageError){
     setError("The document register entry was deleted and the listing status was synchronized, but the stored file could not be removed: "+storageError.message);
     await loadDocs(listingId);
     return;
    }
    setMessage("Listing document deleted. The listing has been restored if no other approved cancellation document remains.");
   }catch(e){setError(e?.message||"Could not delete the listing document.");}
   finally{setBusy(false)}
  }
 async function cancelReviewSubmission(){
  if(!selected?.id||isAdmin||String(selected.status||"").toUpperCase()!=="SUBMITTED")return;
  if(!window.confirm("Cancel this listing submission? It will return to your editable listings so you can make changes and submit it again."))return;
  setBusy(true);setError("");setMessage("");
  try{
   const {data,error:e}=await supabase.from("dv_accounting_listing_submissions").update({status:"DRAFT",updated_at:new Date().toISOString()}).eq("id",selected.id).eq("agent_id",agentId).eq("status","SUBMITTED").select().single();
   if(e)throw e;if(!data)throw new Error("This listing is no longer awaiting review. Refresh the page and try again.");
   setSelected(data);setMessage("Submission cancelled and moved to Draft Listings. You can edit it and submit it again.");await load();
  }catch(e){setError(e?.message||"Could not cancel the listing submission.");}
  finally{setBusy(false)}
 }
 const canEditPermission=isAdmin||(!selected||["DRAFT","NEEDS_CHANGES","CANCELLED"].includes(selected.status));const canEdit=canEditPermission&&isEditing;
 const canUploadDocs=isAdmin||!selected||!!selected.id;
 async function submitChangeRequest(){if(!selected?.id||!String(requestText||"").trim()){setError("Describe the listing change you want the admin team to make.");return}setBusy(true);setError("");setMessage("");const {data,error:e}=await supabase.from("dv_accounting_listing_change_requests").insert([{listing_id:selected.id,requested_by:user?.id,request_text:requestText.trim()}]).select().single();if(e)setError("Could not send change request: "+e.message);else{setChangeRequests(old=>[data,...old]);setRequestText("");setMessage("Your change request has been sent to the admin team. The approved listing details remain locked.")}setBusy(false)}
 async function completeChangeRequest(item){setBusy(true);setError("");const {data,error:e}=await supabase.from("dv_accounting_listing_change_requests").update({status:"COMPLETED",reviewed_by:user?.id||null,reviewed_at:new Date().toISOString()}).eq("id",item.id).select().single();if(e)setError("Could not update request: "+e.message);else{setChangeRequests(old=>old.map(x=>x.id===item.id?data:x));setMessage("Change request marked as handled.")}setBusy(false)}
 // Always display configured requirements, including those not uploaded yet.
 const isLeaseListing=String(form.listing_type||selected?.listing_type||"SALE").toUpperCase()==="LEASE";
 const partyLabel=isLeaseListing?"Landlord":"Seller";
 const partyPlural=isLeaseListing?"landlords":"sellers";
 const allListingRequirements=useMemo(()=>requirements.map(item=>item.code==="SELLER_DIRECTION"?{...item,label:isLeaseListing?"Landlord Direction / Authorization":"Seller Direction / Authorization"}:item),[requirements,isLeaseListing]);
 const visibleRequirements=useMemo(()=>allListingRequirements.filter(item=>docs.some(doc=>String(doc.document_type||"").trim().toUpperCase()===String(item.code||"").trim().toUpperCase())),[allListingRequirements,docs]);
 const listingIsDraft=row=>String(row.status||"").toUpperCase()==="DRAFT";
 const listingIsCancelled=row=>String(row.status||"").toUpperCase()==="CANCELLED";
 const listingIsSold=row=>/sold|closed|completed/i.test(String(row.status||""));
 const listingIsExpired=row=>/expired/i.test(String(row.status||""))||(!row.status&&!!row.listing_expiry_date&&row.listing_expiry_date<new Date().toISOString().slice(0,10));
 const listingIsCurrent=row=>["PUBLISHED","APPROVED","APPROVED_WITH_CHANGES"].includes(String(row.status||"").toUpperCase())&&!listingIsSold(row)&&!listingIsExpired(row)&&!listingIsCancelled(row);
 const listingCounts=useMemo(()=>({ALL:rows.length,DRAFT:rows.filter(listingIsDraft).length,CURRENT:rows.filter(listingIsCurrent).length,SOLD:rows.filter(listingIsSold).length,EXPIRED:rows.filter(listingIsExpired).length,CANCELLED:rows.filter(listingIsCancelled).length,REVIEW:rows.filter(row=>String(row.status||"").toUpperCase()==="SUBMITTED").length}),[rows]);
 const visibleListingRows=useMemo(()=>{const term=listingSearch.trim().toLowerCase();let result=rows.filter(row=>{const filterAgent=agents.find(a=>a.id===row.agent_id);const listingType=String(row.listing_type||"SALE").toUpperCase()==="LEASE"?"LEASE":"SALE";if(listingTypeFilter!=="ALL"&&listingType!==listingTypeFilter)return false;if(listingBranchFilter==="PROGRESS_DEFAULT"&&filterAgent?.branch_id)return false;if(listingBranchFilter!=="ALL"&&listingBranchFilter!=="PROGRESS_DEFAULT"&&filterAgent?.branch_id!==listingBranchFilter)return false;if(listingView==="DRAFT"&&!listingIsDraft(row))return false;if(listingView==="CURRENT"&&!listingIsCurrent(row))return false;if(listingView==="SOLD"&&!listingIsSold(row))return false;if(listingView==="EXPIRED"&&!listingIsExpired(row))return false;if(listingView==="CANCELLED"&&!listingIsCancelled(row))return false;if(listingView==="REVIEW"&&String(row.status||"").toUpperCase()!=="SUBMITTED")return false;return !term||[row.property_address,row.street_number,row.street_name,row.unit_number,row.city,row.province,row.postal_code,row.listing_number,row.mls_number,row.status,row.listing_type,row.property_type,row.notes,row.agent_name,agents.find(a=>a.id===row.agent_id)?.first_name,agents.find(a=>a.id===row.agent_id)?.last_name].filter(Boolean).join(" ").toLowerCase().includes(term)});result=[...result].sort((a,b)=>{if(listingSort.startsWith("PRICE")){const av=Number(a.asking_price??a.list_price),bv=Number(b.asking_price??b.list_price),ar=a.asking_price??a.list_price,br=b.asking_price??b.list_price;const an=ar!==null&&ar!==undefined&&ar!==""&&Number.isFinite(av),bn=br!==null&&br!==undefined&&br!==""&&Number.isFinite(bv);if(!an&&!bn)return 0;if(!an)return 1;if(!bn)return -1;return listingSort==="PRICE_ASC"?av-bv:bv-av}if(listingSort.startsWith("AGENT")){const agentName=row=>{const agent=agents.find(item=>item.id===row.agent_id);return [agent?.first_name,agent?.last_name].filter(Boolean).join(" ").trim()};const aa=agentName(a),bb=agentName(b);if(!aa&&!bb)return 0;if(!aa)return 1;if(!bb)return -1;const compared=aa.localeCompare(bb,undefined,{numeric:true,sensitivity:"base"});return listingSort==="AGENT_ASC"?compared:-compared}if(listingSort.startsWith("LISTING_DATE")){const av=a.listing_start_date||null,bv=b.listing_start_date||null;if(!av&&!bv)return 0;if(!av)return 1;if(!bv)return -1;const compared=String(av).localeCompare(String(bv));return listingSort==="LISTING_DATE_ASC"?compared:-compared}const aa=[a.property_address,a.street_number,a.street_name,a.unit_number,a.city].filter(Boolean).join(" ").toLowerCase(),bb=[b.property_address,b.street_number,b.street_name,b.unit_number,b.city].filter(Boolean).join(" ").toLowerCase();return listingSort==="ADDRESS_ASC"?aa.localeCompare(bb,undefined,{numeric:true,sensitivity:"base"}):bb.localeCompare(aa,undefined,{numeric:true,sensitivity:"base"})});return result},[rows,listingSearch,agents,listingView,listingBranchFilter,listingTypeFilter,listingSort]);
 const inp=(key,caption,type="text",opts=null)=><label style={labelStyle}>{caption}{opts?<select disabled={!canEdit} style={fieldStyle} value={form[key]||""} onChange={e=>setForm(v=>({...v,[key]:e.target.value,...(key==="property_type"?{property_classification:e.target.value==="COMMERCIAL"?"COMMERCIAL":"RESIDENTIAL"}:{})}))}>{opts.map(o=><option key={o[0]} value={o[0]}>{o[1]}</option>)}</select>:key==="asking_price"?<MoneyInput disabled={!canEdit} style={fieldStyle} value={form[key]??""} onChange={e=>setForm(v=>({...v,[key]:e.target.value}))}/>:<input disabled={!canEdit} style={fieldStyle} type={type} value={form[key]??""} onChange={e=>setForm(v=>({...v,[key]:e.target.value}))} />}</label>;
 const streetInp=(key,caption)=><label style={labelStyle}>{caption}<input disabled={!canEdit} style={fieldStyle} type="text" value={form[key]??""} onChange={e=>setForm(v=>{const value=e.target.value;const next={...v,[key]:value};next.property_address=formatStreetAddress(next.street_number,next.street_name);return next;})} /></label>;
 if (activeTab === "DEPOSIT_INSTRUCTIONS") return <ListingDepositInstructions listings={isAdmin?rows:rows.filter(row=>row.agent_id===agentId||(Array.isArray(row.additional_agent_ids)&&row.additional_agent_ids.includes(agentId)))} agents={agents} user={user} adminMode={isAdmin} onBack={()=>setActiveTab("PROPERTY")}/>;
 return <div style={{display:"grid",gap:14}}>
  <div className="pagehead"><div><h1 style={{display:"flex",alignItems:"center",gap:10,flexWrap:"wrap"}}>{selected||newListing?(selected?(form.property_address||"Listing Details"):"Add Listing"):"Listings"}{selected&&<span className="pill" style={{fontSize:13,fontWeight:600}}>MLS #: {selected.exclusive_listing?"EXCLUSIVE":(form.mls_number||selected.mls_number||"Not assigned")}</span>}</h1><p>{selected||newListing?"Manage property details, required paperwork, and listing review in the full workspace.":"Listing paperwork submission, compliance review, and REALM MLS tracking."}</p></div><div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button type="button" className="secondary" onClick={()=>{setSelected(null);setNewListing(false);setActiveTab("DEPOSIT_INSTRUCTIONS");setError("");setMessage("");}}><Send size={15}/> Send Deposit Instructions</button>{selected&&canReceiveDeposit&&<button className="primary" type="button" onClick={openReceiveDeposit}><ReceiptText size={15}/> Receive Deposit</button>}{(selected||newListing)&&<button className="secondary" type="button" onClick={()=>{setSelected(null);setNewListing(false);setDocs([]);setPreviewDocument(null);setPreviewUrl("");setFileBatch([]);setSplitPreview(null);setError("");setMessage("");}}>← Back to Listings</button>}{!(selected||newListing)&&<button className="primary" type="button" onClick={startNew}>{isAdmin?"+ Add Listing for Agent":"+ Add Listing"}</button>}</div></div>
  {error&&<div className="notice" role="alert"><AlertCircle size={16}/> {error}</div>}{message&&<div className="notice" role="status"><CheckCircle2 size={16}/> {message}</div>}
  <div className={"listing-page-workspace "+((selected||newListing)?"listing-page-detail":"listing-page-list")}>
   {!(selected||newListing)&&<section className="panel listing-list-panel" style={{padding:12}}><div className="paneltitle"><h2 style={{fontSize:16,margin:0}}>{isAdmin?"Listing Review Queue":"My Listings"}</h2><button className="secondary" type="button" onClick={load}><RefreshCw size={14}/> Refresh</button></div><div className="transaction-toolbar listing-search-toolbar" style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"center"}}><label style={{display:"flex",alignItems:"center",gap:7,fontSize:12,fontWeight:600,whiteSpace:"nowrap"}}>Type <select aria-label="Filter listings by sale or lease" value={listingTypeFilter} onChange={e=>{setListingTypeFilter(e.target.value);setListingPage(0)}} style={{...fieldStyle,width:"auto",minWidth:130}}><option value="ALL">All Types</option><option value="SALE">Sale</option><option value="LEASE">Lease</option></select></label><div className="search" style={{flex:"1 1 300px"}}><Search size={16}/><input aria-label="Search listings" placeholder="Search address, listing number, agent, MLS or status..." value={listingSearch} onChange={e=>{setListingSearch(e.target.value);setListingPage(0)}}/></div><label style={{display:"flex",alignItems:"center",gap:7,fontSize:12,fontWeight:600,whiteSpace:"nowrap"}}>Branch <select aria-label="Filter listings by branch" value={listingBranchFilter} onChange={e=>{setListingBranchFilter(e.target.value);setListingPage(0)}} style={{...fieldStyle,width:"auto",minWidth:190}}><option value="ALL">All Branches</option><option value="PROGRESS_DEFAULT">Progress Office (default)</option>{branches.map(branch=><option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label></div><div style={{display:"flex",gap:7,flexWrap:"wrap",alignItems:"center",justifyContent:"space-between",margin:"10px 0 12px"}}><div role="tablist" aria-label="Listing status filter" style={{display:"flex",gap:6,flexWrap:"wrap"}}>{[["ALL","All Listings"],["DRAFT","Draft Listings"],["CURRENT","Current Listings"],["SOLD","Sold Listings"],["EXPIRED","Expired Listings"],["CANCELLED","Cancelled Listings"],...(listingCounts.REVIEW>0?[["REVIEW","Waiting for Review"]]:[])].map(([key,label])=><button key={key} type="button" role="tab" aria-selected={listingView===key} className={key==="REVIEW"?"":"".concat(listingView===key?"primary":"secondary")} onClick={()=>{setListingView(key);setListingPage(0)}} style={{padding:"7px 10px",fontSize:12,...(key==="REVIEW"?{background:listingView===key?"#b42318":"#d92d20",color:"#fff",border:"1px solid #b42318",fontWeight:700}:{})}}>{label} ({listingView===key?`${visibleListingRows.length} of ${listingCounts[key]}`:listingCounts[key]})</button>)}</div><label style={{display:"flex",alignItems:"center",gap:7,fontSize:12,fontWeight:600,whiteSpace:"nowrap"}}>Sort by <select aria-label="Sort listings" value={listingSort} onChange={e=>setListingSort(e.target.value)} style={{...fieldStyle,width:"auto",minWidth:160}}><option value="ADDRESS_ASC">Address: A to Z</option><option value="ADDRESS_DESC">Address: Z to A</option><option value="AGENT_ASC">Agent: A to Z</option><option value="AGENT_DESC">Agent: Z to A</option><option value="PRICE_ASC">Price: Low to High</option><option value="PRICE_DESC">Price: High to Low</option><option value="LISTING_DATE_ASC">Listing Date: Oldest First</option><option value="LISTING_DATE_DESC">Listing Date: Newest First</option></select></label></div>
    {loading?<p className="muted" style={{padding:"8px 2px",margin:0}}>Loading listings…</p>:!visibleListingRows.length?<p className="muted" style={{padding:"8px 2px",margin:0}}>{rows.length?"No listings match your search.":"No listing submissions yet."}</p>:<div style={{display:"grid",gap:3}}>{visibleListingRows.map((row,index)=>{const primaryAgent=agents.find(a=>a.id===row.agent_id);const listingBranch=branches.find(b=>b.id===primaryAgent?.branch_id);const extraAgents=Array.isArray(row.additional_agent_ids)?row.additional_agent_ids.filter(id=>id!==row.agent_id).length:0;return <div key={row.id} style={{display:"flex",alignItems:"stretch",gap:6,minWidth:0}}><button type="button" onClick={()=>openListing(row)} style={{flex:"1 1 auto",display:"flex",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",gap:"4px 12px",textAlign:"left",padding:"6px 9px",border:"1px solid "+(selected?.id===row.id?"#9e8556":"#e4e7ec"),borderRadius:5,background:selected?.id===row.id?"#f8f5ee":"white",cursor:"pointer",minWidth:0}}><span style={{display:"flex",alignItems:"baseline",flexWrap:"wrap",gap:"2px 9px",flex:"1 1 250px",minWidth:0}}><span style={{fontSize:11,fontWeight:800,color:"#9e8556",flex:"0 0 auto"}}>{index+1}.</span><b style={{fontSize:13,lineHeight:1.3,overflowWrap:"anywhere"}}>{row.property_address}{row.unit_number?" #"+row.unit_number:""}</b><span className="muted" style={{fontSize:11}}>{[row.city,row.province].filter(Boolean).join(", ")}</span></span><span style={{display:"flex",alignItems:"center",flexWrap:"wrap",gap:"3px 10px",fontSize:11}}>{(listingIsSold(row)&&row.sold_price!=null&&row.sold_price!==""?row.sold_price:row.asking_price)!=null&&(listingIsSold(row)&&row.sold_price!=null&&row.sold_price!==""?row.sold_price:row.asking_price)!==""&&<b style={{fontSize:12,color:"#0f2141"}}>{Number(listingIsSold(row)&&row.sold_price!=null&&row.sold_price!==""?row.sold_price:row.asking_price).toLocaleString("en-CA",{style:"currency",currency:"CAD",maximumFractionDigits:0})}</b>}<span className="muted">{[String(row.listing_type||"").toUpperCase()==="LEASE"?"Lease":"Sale",String(row.property_classification||"RESIDENTIAL").toUpperCase()==="COMMERCIAL"?"Commercial":"Residential",(String(row.property_type||"").toUpperCase()!==String(row.property_classification||"RESIDENTIAL").toUpperCase()?String(row.property_type||"").replaceAll("_"," ").toLowerCase().replace(/^./,c=>c.toUpperCase()):null)].filter(Boolean).join(" · ")}</span>{row.exclusive_listing?<span style={{fontWeight:800,color:"#9e8556"}}>MLS EXCLUSIVE</span>:row.mls_number&&<span>MLS {row.mls_number}</span>}{isAdmin&&<span className="muted" style={{maxWidth:220,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}} title={"Primary agent: "+([primaryAgent?.first_name,primaryAgent?.last_name].filter(Boolean).join(" ")||row.agent_id)}>{[primaryAgent?.first_name,primaryAgent?.last_name].filter(Boolean).join(" ")||"Agent not found"}{extraAgents?" +"+extraAgents:""}</span>}<span style={{fontSize:10,fontWeight:700,color:"#0f2141",background:"#eef2f7",border:"1px solid #d7deea",borderRadius:4,padding:"3px 6px"}} title="Branch assigned to the primary listing agent">{listingBranch?.name||"Progress Office"}</span></span><span style={{fontSize:10,fontWeight:700,whiteSpace:"normal",padding:"4px 7px",borderRadius:4,border:"1px solid "+(row.status==="APPROVED_WITH_CHANGES"||(row.status==="PUBLISHED"&&!!String(row.admin_notes||"").trim())?"#d97706":"#e4e7ec"),background:(row.status==="APPROVED_WITH_CHANGES"||(row.status==="PUBLISHED"&&!!String(row.admin_notes||"").trim()))?"#fffaeb":"#f8fafc",color:(row.status==="APPROVED_WITH_CHANGES"||(row.status==="PUBLISHED"&&!!String(row.admin_notes||"").trim()))?"#92400e":"#344054"}}>{row.status==="APPROVED_WITH_CHANGES"||(row.status==="PUBLISHED"&&!!String(row.admin_notes||"").trim())?"⚠ Minor changes — review":statusLabel(row.status)}</span>{isAdmin&&(row.status==="APPROVED_WITH_CHANGES"||(row.status==="PUBLISHED"&&!!String(row.admin_notes||"").trim()))&&<span style={{flex:"1 0 100%",boxSizing:"border-box",marginTop:3,padding:"8px 10px",borderRadius:5,border:"2px solid #fdb022",background:"#fffaeb",color:"#92400e",fontSize:12,whiteSpace:"normal",overflowWrap:"anywhere"}}><b>⚠ ADMIN ATTENTION — MINOR CHANGES REQUIRED</b><div style={{marginTop:3}}>{String(row.admin_notes||"No concern details entered. Open listing and add review notes.").trim()}</div></span>}</button>{!isAdmin&&String(row.status||"").toUpperCase()==="DRAFT"&&row.agent_id===agentId&&<button type="button" className="textbutton danger" disabled={busy} title="Delete draft listing" aria-label={"Delete draft listing "+addressLabel(row)} onClick={e=>{e.stopPropagation();deleteDraftListing(row)}} style={{alignSelf:"center",whiteSpace:"nowrap",padding:"7px 9px",border:"1px solid #fecdca",borderRadius:5}}><Trash2 size={14}/> Delete draft</button>}</div>})}</div>}
   {isAdmin&&<div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,paddingTop:10}}><span className="muted">Showing {listingPage*50+1}–{listingPage*50+rows.length} listings · Page {listingPage+1}</span><div style={{display:"flex",gap:8}}><button className="secondary" type="button" disabled={listingPage===0||loading} onClick={()=>setListingPage(p=>Math.max(0,p-1))}>Previous</button><button className="secondary" type="button" disabled={!listingHasNext||loading} onClick={()=>setListingPage(p=>p+1)}>Next</button></div></div>}
   </section>}
   {(selected||newListing)&&<section className="panel listing-detail-panel" style={{padding:16}}>
    <>
     <div className="paneltitle"><h2 style={{fontSize:16,margin:0}}>{selected?"Listing Details":"New Listing Submission"}</h2><div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>{selected&&<span className="pill">{statusLabel(selected.status)}</span>}{selected&&canEditPermission&&!isEditing&&<button type="button" className="primary" onClick={()=>setIsEditing(true)}><Pencil size={14}/> Edit Listing</button>}{selected&&canEditPermission&&isEditing&&<button type="button" className="secondary" disabled={busy} onClick={()=>openListing(selected)}>Cancel Edit</button>}{!isAdmin&&selected&&String(selected.status||"").toUpperCase()==="SUBMITTED"&&<button className="secondary" type="button" disabled={busy} onClick={cancelReviewSubmission}><XCircle size={14}/> Cancel Submission</button>}</div></div>
     <div className="listing-detail-tabs" role="tablist" aria-label="Listing details"><button type="button" role="tab" aria-selected={activeTab==="PROPERTY"} className={activeTab==="PROPERTY"?"active":""} onClick={()=>setActiveTab("PROPERTY")}><Building2 size={15}/> Property Information</button><button type="button" role="tab" aria-selected={activeTab==="DOCUMENTS"} className={activeTab==="DOCUMENTS"?"active":""} onClick={()=>setActiveTab("DOCUMENTS")}><FileText size={15}/> Documents <span className="listing-tab-count">{docs.length}</span></button></div>
     {activeTab==="PROPERTY"&&<div className="listing-property-tab">
     {isAdmin&&<label style={{...labelStyle,marginBottom:9}}>Primary / Responsible Agent *<AgentSearchSelect disabled={!canEdit} agents={agents} value={assignedAgentId} onChange={id=>{setAssignedAgentId(id);setAdditionalAgentIds(ids=>ids.filter(existing=>existing!==id))}}/></label>}<div style={{marginBottom:10}}><label style={labelStyle}>Additional Representing Agents (optional)<input disabled={!canEdit} style={fieldStyle} value={additionalAgentSearch} onChange={e=>setAdditionalAgentSearch(e.target.value)} placeholder="Search agents by name..."/><select disabled={!canEdit} multiple style={{...fieldStyle,minHeight:82}} value={additionalAgentIds} onChange={e=>setAdditionalAgentIds(Array.from(e.target.selectedOptions).map(o=>o.value).filter(id=>id!==(isAdmin?assignedAgentId:agentId)))}>{agents.filter(a=>a.id!==(isAdmin?assignedAgentId:agentId)&&([a.first_name,a.last_name,a.full_name,a.email,a.agent_number].filter(Boolean).join(" ").toLowerCase().includes(additionalAgentSearch.toLowerCase()))).map(a=><option key={a.id} value={a.id}>{[a.first_name,a.last_name].filter(Boolean).join(" ")||a.full_name||a.email||a.id}</option>)}</select><small className="muted">Search by name, then select one or more agents. Hold Ctrl (Windows) or Command (Mac) to select multiple matches.</small></label></div>
     <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(180px,1fr))",gap:9}}>
      {streetInp("street_number","Street number *")}{streetInp("street_name","Street name *")}{inp("unit_number","Unit #")}{inp("city","City *")}{inp("province","Province", "text", [["ON","Ontario"],["AB","Alberta"],["BC","British Columbia"],["QC","Quebec"],["Other","Other"]])}{inp("postal_code","Postal code")}{inp("property_classification","Property classification","text",[["RESIDENTIAL","Residential"],["COMMERCIAL","Commercial"]])}{inp("property_type","Property type","text",[["RESIDENTIAL","Residential"],["CONDO","Condo"],["COMMERCIAL","Commercial"],["LAND","Land"],["OTHER","Other"]])}{inp("listing_type","Listing type","text",[["SALE","For Sale"],["LEASE","For Lease"]])}{inp("asking_price","Asking price","number")}{inp("listing_start_date","Listing start date","date")}{inp("listing_expiry_date","Listing expiry date","date")}
     </div>
     <section style={{marginTop:14,padding:12,border:"1px solid #d0d5dd",borderRadius:8,background:"#fcfcfd"}}><h3 style={{fontSize:14,margin:"0 0 10px",color:"#0f2141"}}>{partyLabel} Details</h3>{canEdit?<div>{selected&&!String(form.seller_name||"").trim()&&!String(form.seller_first_name||"").trim()&&!String(form.seller_company_name||"").trim()&&!(Array.isArray(form.additional_sellers)&&form.additional_sellers.length)&&<div className="notice" style={{marginBottom:10}}>{`No ${partyLabel.toLowerCase()} information was found in this listing or in a matching trade submission. Use Edit Listing to enter the ${partyLabel.toLowerCase()} details.`}</div>}<div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(190px,1fr))",gap:9}}><label style={labelStyle}>{partyLabel} type<select disabled={!canEdit} style={fieldStyle} value={form.seller_type||"INDIVIDUAL"} onChange={e=>setForm(v=>({...v,seller_type:e.target.value,seller_first_name:"",seller_last_name:"",seller_company_name:"",seller_representative_first_name:"",seller_representative_last_name:""}))}><option value="INDIVIDUAL">Individual</option><option value="COMPANY">Company / Corporation</option></select></label>{form.seller_type==="COMPANY"?<><label style={labelStyle}>Company legal name<input disabled={!canEdit} style={fieldStyle} value={form.seller_company_name||""} onChange={e=>setForm(v=>({...v,seller_company_name:e.target.value}))} placeholder="Registered company name"/></label><label style={labelStyle}>Representative first name<input disabled={!canEdit} style={fieldStyle} value={form.seller_representative_first_name||""} onChange={e=>setForm(v=>({...v,seller_representative_first_name:e.target.value}))} placeholder="First name"/></label><label style={labelStyle}>Representative last name<input disabled={!canEdit} style={fieldStyle} value={form.seller_representative_last_name||""} onChange={e=>setForm(v=>({...v,seller_representative_last_name:e.target.value}))} placeholder="Last name"/></label></>:<><label style={labelStyle}>{partyLabel} first name<input disabled={!canEdit} style={fieldStyle} value={form.seller_first_name||""} onChange={e=>setForm(v=>({...v,seller_first_name:e.target.value}))} placeholder="First name"/></label><label style={labelStyle}>{partyLabel} last name<input disabled={!canEdit} style={fieldStyle} value={form.seller_last_name||""} onChange={e=>setForm(v=>({...v,seller_last_name:e.target.value}))} placeholder="Last name"/></label></>}<label style={labelStyle}>{partyLabel} phone<input disabled={!canEdit} style={fieldStyle} type="tel" value={form.seller_phone||""} onChange={e=>setForm(v=>({...v,seller_phone:e.target.value}))} placeholder="Phone number"/></label><label style={labelStyle}>{partyLabel} email<input disabled={!canEdit} style={fieldStyle} type="email" value={form.seller_email||""} onChange={e=>setForm(v=>({...v,seller_email:e.target.value}))} placeholder="Email address"/></label><label style={{...labelStyle,gridColumn:"1 / -1"}}>{partyLabel} mailing address<textarea disabled={!canEdit} rows={2} style={fieldStyle} value={form.seller_mailing_address||""} onChange={e=>setForm(v=>({...v,seller_mailing_address:e.target.value}))} placeholder="Mailing address, if different from property address"/></label></div><div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8,marginTop:12}}><strong style={{fontSize:12}}>{`Additional ${partyPlural} / co-owners`}</strong>{canEdit&&<button type="button" className="secondary" onClick={()=>setForm(v=>({...v,additional_sellers:[...(Array.isArray(v.additional_sellers)?v.additional_sellers:[]),{seller_type:"INDIVIDUAL",first_name:"",last_name:"",company_name:"",representative_first_name:"",representative_last_name:"",phone:"",email:"",mailing_address:""}]}))}>{`Add ${partyLabel}`}</button>}</div>{(Array.isArray(form.additional_sellers)?form.additional_sellers:[]).map((seller,index)=><div key={index} style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(180px,1fr))",gap:8,padding:"10px 0",borderTop:"1px solid #e4e7ec",marginTop:8}}><label style={labelStyle}>{partyLabel} {index+2} type<select disabled={!canEdit} style={fieldStyle} value={seller.seller_type||"INDIVIDUAL"} onChange={e=>setForm(v=>({...v,additional_sellers:v.additional_sellers.map((x,i)=>i===index?{...x,seller_type:e.target.value,first_name:"",last_name:"",company_name:"",representative_first_name:"",representative_last_name:""}:x)}))}><option value="INDIVIDUAL">Individual</option><option value="COMPANY">Company / Corporation</option></select></label>{seller.seller_type==="COMPANY"?<><label style={labelStyle}>Company legal name<input disabled={!canEdit} style={fieldStyle} value={seller.company_name||""} onChange={e=>setForm(v=>({...v,additional_sellers:v.additional_sellers.map((x,i)=>i===index?{...x,company_name:e.target.value}:x)}))} placeholder="Registered company name"/></label><label style={labelStyle}>Representative first name<input disabled={!canEdit} style={fieldStyle} value={seller.representative_first_name||""} onChange={e=>setForm(v=>({...v,additional_sellers:v.additional_sellers.map((x,i)=>i===index?{...x,representative_first_name:e.target.value}:x)}))}/></label><label style={labelStyle}>Representative last name<input disabled={!canEdit} style={fieldStyle} value={seller.representative_last_name||""} onChange={e=>setForm(v=>({...v,additional_sellers:v.additional_sellers.map((x,i)=>i===index?{...x,representative_last_name:e.target.value}:x)}))}/></label></>:<><label style={labelStyle}>First name<input disabled={!canEdit} style={fieldStyle} value={seller.first_name||""} onChange={e=>setForm(v=>({...v,additional_sellers:v.additional_sellers.map((x,i)=>i===index?{...x,first_name:e.target.value}:x)}))}/></label><label style={labelStyle}>Last name<input disabled={!canEdit} style={fieldStyle} value={seller.last_name||""} onChange={e=>setForm(v=>({...v,additional_sellers:v.additional_sellers.map((x,i)=>i===index?{...x,last_name:e.target.value}:x)}))}/></label></>}<label style={labelStyle}>Phone<input disabled={!canEdit} style={fieldStyle} type="tel" value={seller.phone||""} onChange={e=>setForm(v=>({...v,additional_sellers:v.additional_sellers.map((x,i)=>i===index?{...x,phone:e.target.value}:x)}))}/></label><label style={labelStyle}>Email<input disabled={!canEdit} style={fieldStyle} type="email" value={seller.email||""} onChange={e=>setForm(v=>({...v,additional_sellers:v.additional_sellers.map((x,i)=>i===index?{...x,email:e.target.value}:x)}))}/></label><label style={{...labelStyle,gridColumn:"1 / -1"}}>Mailing address<textarea disabled={!canEdit} rows={2} style={fieldStyle} value={seller.mailing_address||""} onChange={e=>setForm(v=>({...v,additional_sellers:v.additional_sellers.map((x,i)=>i===index?{...x,mailing_address:e.target.value}:x)}))}/></label>{canEdit&&<button type="button" className="textbutton danger" style={{justifySelf:"start"}} onClick={()=>setForm(v=>({...v,additional_sellers:v.additional_sellers.filter((_,i)=>i!==index)}))}>{`Remove ${partyLabel.toLowerCase()}`}</button>}</div>)}</div>:(()=>{const sellers=[{...form,seller_type:form.seller_type||"INDIVIDUAL",first_name:form.seller_first_name,last_name:form.seller_last_name,company_name:form.seller_company_name,representative_first_name:form.seller_representative_first_name,representative_last_name:form.seller_representative_last_name,phone:form.seller_phone,email:form.seller_email,mailing_address:form.seller_mailing_address},...(Array.isArray(form.additional_sellers)?form.additional_sellers:[])].filter(s=>sellerFullName(s));return <div style={{display:"grid",gap:7}}>{sellers.length?sellers.map((seller,index)=><div key={index} style={{padding:"8px 10px",border:"1px solid #e4e7ec",borderRadius:6,background:"#fff",display:"grid",gap:3}}><div style={{display:"flex",alignItems:"baseline",gap:8,flexWrap:"wrap"}}><strong style={{fontSize:13,color:"#0f2141"}}>{sellerFullName(seller)}</strong><span style={{fontSize:10,color:"#667085"}}>{index===0?"Primary "+partyLabel.toLowerCase():"Co-owner"}</span></div>{[seller.phone&&("Phone: "+seller.phone),seller.email&&("Email: "+seller.email),seller.mailing_address&&("Mailing address: "+seller.mailing_address)].filter(Boolean).map((detail,i)=><div key={i} style={{fontSize:11,color:"#475467",overflowWrap:"anywhere"}}>{detail}</div>)}</div>):<div className="muted" style={{fontSize:12}}>{`No ${partyLabel.toLowerCase()} information recorded.`}</div>}</div>})()}</section>
     <label style={{...labelStyle,marginTop:9}}>Notes / special instructions<textarea disabled={!canEdit} rows={3} style={fieldStyle} value={form.notes||""} onChange={e=>setForm(v=>({...v,notes:e.target.value}))}/></label>
     {canEdit&&<div style={{display:"grid",gap:8,marginTop:10}}>{missingRequiredDocuments.length>0&&<div style={{border:"1px solid #f0c36d",background:"#fffaeb",borderRadius:7,padding:10,display:"grid",gap:7}}><strong style={{fontSize:13}}>Required documents missing</strong><div style={{fontSize:12}}>Missing: {missingRequiredDocuments.join(", ")}. You can still submit for review by explaining why these documents are not attached yet.</div><label style={{...labelStyle,fontSize:12}}>Reason for missing documents<textarea rows={3} required value={submissionReason} onChange={e=>setSubmissionReason(e.target.value)} placeholder="Explain why the required document(s) are missing and when they will be provided." style={fieldStyle}/></label><div style={{fontSize:11,color:"#7a4b00"}}>Your explanation will be saved with the listing notes for the reviewer.</div></div>}<div style={{display:"flex",gap:7,flexWrap:"wrap"}}><button className="secondary" type="button" disabled={busy} onClick={()=>saveDraft(false)}><Save size={14}/> Save Draft</button><button className="secondary" type="button" disabled={busy} onClick={async()=>{const saved=await saveDraft(false,true);if(saved)setActiveTab("DOCUMENTS")}}><Save size={14}/> Next <span style={{fontSize:12}}>→</span></button>{selected&&canEdit&&<button className="primary" type="button" disabled={busy} onClick={()=>saveDraft(true)}><Send size={14}/> {missingRequiredDocuments.length?"Submit with Reason":"Submit for Review"}</button>}</div></div>}
     </div>}
     {activeTab==="DOCUMENTS"&&(selected||newListing)&&<div className="listing-documents-tab"><div style={{marginTop:8,paddingTop:4}}><h3 style={{fontSize:15,margin:"0 0 8px"}}>Documents & Requirements</h3><p className="muted" style={{fontSize:11,margin:"0 0 8px"}}>{selected?"Upload each document against the configured Listing requirements below.":"Your first upload automatically saves this listing as a draft, then uploads the paperwork. Enter the required property details and agent first."}</p><div className="listing-requirement-preview-workspace">
       <div className="listing-requirement-list" aria-label="Uploaded listing documents">{visibleRequirements.length?visibleRequirements.map(r=>{const categoryDocs=docs.filter(d=>d.document_type===r.code);const expanded=!!expandedListingRequirements[r.code];return <div key={r.code} style={{borderBottom:"1px solid #e4e7ec",paddingBottom:4}}><div style={{display:"flex",alignItems:"stretch",gap:3}}><button type="button" className={"listing-requirement-item"+(selectedRequirementCode===r.code?" active":"")} style={{display:"flex",alignItems:"center",gap:8,flex:1,minWidth:0}} onClick={()=>{setSelectedRequirementCode(r.code);const match=categoryDocs.slice(-1)[0];if(match)openDocument(match);}} aria-pressed={selectedRequirementCode===r.code}><FileText size={16}/><span className="listing-requirement-label" style={{flex:1,minWidth:0}}>{r.label}{r.required?" *":""}</span><span style={{display:"inline-flex",alignItems:"center",justifyContent:"flex-end",gap:4,flexWrap:"wrap",fontSize:11,whiteSpace:"nowrap"}}>{categoryDocs.filter(d=>d.review_status==="APPROVED").length>0&&<span style={{padding:"2px 5px",borderRadius:10,background:"#dcfce7",color:"#166534",fontSize:10,fontWeight:800}}>Approved: {categoryDocs.filter(d=>d.review_status==="APPROVED").length}</span>}{categoryDocs.filter(d=>d.review_status==="NOT_APPROVED").length>0&&<span style={{padding:"2px 5px",borderRadius:10,background:"#fee2e2",color:"#b91c1c",fontSize:10,fontWeight:800}}>Not approved: {categoryDocs.filter(d=>d.review_status==="NOT_APPROVED").length}</span>}{categoryDocs.filter(d=>!["APPROVED","NOT_APPROVED"].includes(String(d.review_status||"PENDING").toUpperCase())).length>0&&<span style={{padding:"2px 5px",borderRadius:10,background:"#fef3c7",color:"#92400e",fontSize:10,fontWeight:800}}>Pending: {categoryDocs.filter(d=>!["APPROVED","NOT_APPROVED"].includes(String(d.review_status||"PENDING").toUpperCase())).length}</span>}<span className="listing-requirement-status uploaded">{categoryDocs.length} file{categoryDocs.length===1?"":"s"}</span></span></button><span aria-hidden="true" title="Listing document category" style={{display:"inline-flex",alignItems:"center",color:"#9e8556",fontSize:22,lineHeight:"20px",fontWeight:800,letterSpacing:"-3px",padding:"0 4px",userSelect:"none"}}>⠿</span><button type="button" aria-label={(expanded?"Collapse ":"Expand ")+r.label+" documents"} title={expanded?"Collapse documents":"Expand documents"} onClick={()=>setExpandedListingRequirements(old=>({...old,[r.code]:!old[r.code]}))} style={{width:30,flexShrink:0,border:"1px solid #e4e7ec",borderRadius:6,background:"#fff",color:"#0f2141",fontSize:20,fontWeight:700,cursor:"pointer"}}>{expanded?"−":"+"}</button></div>{(()=>{const exception=requirementExceptions.find(x=>x.document_type===r.code);return <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,flexWrap:"wrap",padding:"6px 8px",margin:"4px 0",border:"1px solid "+(exception?"#86efac":"#e4e7ec"),borderRadius:6,background:exception?"#f0fdf4":"#fff"}}><div style={{fontSize:11,color:exception?"#166534":"#667085",flex:1}}>{exception?"Exception granted: "+exception.reason:categoryDocs.length?categoryDocs.length+" uploaded file(s)":r.required?"Required · Not uploaded":"Optional · Not uploaded"}</div>{isAdmin&&selected?.id&&<button type="button" className="textbutton" disabled={busy} style={{color:exception?"#b42318":"#9e8556"}} onClick={()=>setListingRequirementException(r.code,!exception)}>{exception?"Restore requirement":"Grant exception"}</button>}</div>})()}{expanded&&categoryDocs.map((d,index)=><div key={d.id} style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:5,flexWrap:"wrap",padding:"5px 6px 5px 22px",background:previewDocument?.id===d.id?"#f8f5ee":"#fff",borderRadius:5}}><button type="button" onClick={()=>{setSelectedRequirementCode(r.code);openDocument(d);}} style={{display:"flex",alignItems:"center",gap:5,minWidth:0,flex:"1 1 100px",border:0,padding:0,background:"transparent",color:"#0f2141",textAlign:"left",cursor:"pointer"}}><FileText size={12}/><span style={{fontSize:10,overflowWrap:"anywhere"}}>{d.document_name||("Document "+(index+1))}</span></button>{isAdmin&&<div style={{display:"flex",alignItems:"center",gap:3,flexWrap:"wrap"}}><span style={{fontSize:9,fontWeight:700,padding:"2px 4px",borderRadius:4,background:d.review_status==="APPROVED"?"#ecfdf3":d.review_status==="NOT_APPROVED"?"#fef3f2":"#f8fafc",color:d.review_status==="APPROVED"?"#027a48":d.review_status==="NOT_APPROVED"?"#b42318":"#475467"}} title={d.waiver_reason||"Document review status"}>{d.requirement_waived?"Exception":d.review_status==="APPROVED"?"Approved":d.review_status==="NOT_APPROVED"?"Not Approved":"Pending"}</span><button type="button" className="textbutton" style={{fontSize:10,padding:"2px 3px"}} disabled={busy||d.review_status==="APPROVED"} onClick={e=>{e.stopPropagation();setDocumentReviewStatus(d,"APPROVED")}}>Approve</button><button type="button" className="textbutton" style={{fontSize:10,padding:"2px 3px"}} disabled={busy||d.review_status==="PENDING"} onClick={e=>{e.stopPropagation();setDocumentReviewStatus(d,"PENDING")}}>Pending</button><button type="button" className="textbutton danger" style={{fontSize:10,padding:"2px 3px"}} disabled={busy||d.review_status==="NOT_APPROVED"} onClick={e=>{e.stopPropagation();setDocumentReviewStatus(d,"NOT_APPROVED")}}>Not Approved</button><button type="button" className="textbutton" style={{fontSize:10,padding:"2px 3px",color:d.requirement_waived?"#b42318":"#9e8556"}} disabled={busy} onClick={e=>{e.stopPropagation();setListingDocumentException(d,!d.requirement_waived)}}>{d.requirement_waived?"Restore requirement":"Exception"}</button></div>}</div>)}</div>}):<div className="listing-requirement-preview-empty"><FileText size={30}/><strong>Listing document requirements</strong><span>No listing documents have been uploaded yet. Use the upload controls below to add a document; only document categories with uploaded files will appear in this list.</span></div>}</div>
       <div className="listing-requirement-preview-pane">
        <div className="listing-requirement-preview-heading"><div><strong>{visibleRequirements.find(r=>r.code===selectedRequirementCode)?.label||"Document Preview"}</strong><span>{docs.some(d=>d.document_type===selectedRequirementCode)?"Uploaded document preview":"Required document preview"}</span></div>{previewDocument&&previewDocument.document_type===selectedRequirementCode&&previewUrl&&<><a className="secondary listing-preview-open-link" href={previewUrl} target="_blank" rel="noreferrer">Open in new tab</a>{canDeleteDocuments&&<button type="button" className="textbutton danger" disabled={busy} onClick={()=>deleteListingDocument(previewDocument)}><Trash2 size={14}/> Delete document</button>}</>}</div>
        {isAdmin&&previewDocument&&previewDocument.document_type===selectedRequirementCode&&<div style={{display:"grid",gap:6,marginTop:8,padding:9,border:"1px solid var(--border,#d0d5dd)",borderRadius:7}}>
         <label style={labelStyle}>Note for agent<textarea style={fieldStyle} rows={2} value={previewDocument.review_notes||""} onChange={e=>setPreviewDocument(old=>old?.id===previewDocument.id?{...old,review_notes:e.target.value}:old)} placeholder="Explain what needs to be corrected if this document is not approved."/></label>
         <div style={{display:"flex",gap:7,flexWrap:"wrap"}}><button type="button" className="secondary" disabled={busy} onClick={()=>saveListingReviewNote(previewDocument,previewDocument.review_notes||"")}>Save review note</button><button type="button" className="primary" disabled={busy||!selected?.id} onClick={completeListingReview}>Complete Review & Notify Agent</button></div>
        </div>}
        {previewDocument&&previewDocument.document_type===selectedRequirementCode&&previewUrl?(((previewDocument.mime_type||"").toLowerCase().includes("pdf")||/\.pdf$/i.test(previewDocument.document_name||""))?<iframe title={"Preview "+(visibleRequirements.find(r=>r.code===selectedRequirementCode)?.label||"listing document")} src={previewUrl+"#toolbar=1&navpanes=0&view=FitH"} className="listing-document-preview-frame"/>:((previewDocument.mime_type||"").toLowerCase().startsWith("image/")||/\.(png|jpe?g|gif|webp|tiff?)$/i.test(previewDocument.document_name||""))?<img src={previewUrl} alt={visibleRequirements.find(r=>r.code===selectedRequirementCode)?.label||"Listing document"} className="listing-document-preview-image"/>:<div className="listing-document-preview-other"><FileText size={30}/><p>Preview is not available for this file type.</p><a href={previewUrl} target="_blank" rel="noreferrer">Open document in a new tab</a></div>):<div className="listing-requirement-preview-empty"><FileText size={36}/><strong>{docs.some(d=>d.document_type===selectedRequirementCode)?"Select the requirement again to load its preview":"No document uploaded for this requirement"}</strong><span>{docs.some(d=>d.document_type===selectedRequirementCode)?"Click this document requirement to preview the uploaded file here.":"Upload the corresponding form below. Uploaded filenames are kept out of this view."}</span></div>}
       </div>
      </div>
      {docs.some(d=>d.document_type===selectedRequirementCode)&&<div className="listing-category-files" style={{marginTop:10,padding:10,border:"1px solid var(--border,#d0d5dd)",borderRadius:8}}>
       <strong style={{fontSize:12}}>Files in this category ({docs.filter(d=>d.document_type===selectedRequirementCode).length})</strong>
       <div style={{display:"grid",gap:6,marginTop:7}}>
        {docs.filter(d=>d.document_type===selectedRequirementCode).map((d,index)=><div key={d.id} style={{display:"flex",flexWrap:"wrap",justifyContent:"space-between",alignItems:"center",gap:8,padding:"9px 10px",borderRadius:6,background:previewDocument?.id===d.id?"var(--surface-alt,#f2f4f7)":"transparent",border:"1px solid var(--border,#e4e7ec)"}}>
         <div style={{minWidth:0}}>
          {renamingDocumentId===d.id?<div style={{display:"flex",gap:6,alignItems:"center"}}><input aria-label="Document display name" style={{...fieldStyle,minWidth:0}} value={documentNameDraft} onChange={e=>setDocumentNameDraft(e.target.value)} maxLength={180} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();saveDocumentName(d)}if(e.key==="Escape"){setRenamingDocumentId(null);setDocumentNameDraft("")}}}/><button type="button" className="primary" disabled={busy||!documentNameDraft.trim()} onClick={()=>saveDocumentName(d)}>Save</button><button type="button" className="secondary" onClick={()=>{setRenamingDocumentId(null);setDocumentNameDraft("")}}>Cancel</button></div>:<button type="button" onClick={()=>openDocument(d)} style={{display:"flex",alignItems:"center",gap:7,minWidth:0,width:"100%",border:0,padding:0,background:"transparent",color:"var(--navy)",textAlign:"left",cursor:"pointer"}}><FileText size={15}/><span style={{minWidth:0,overflowWrap:"anywhere",fontSize:12}}>{d.document_name||("Document "+(index+1))}<small className="muted" style={{display:"block"}}>{d.created_at?new Date(d.created_at).toLocaleString():""}</small></span></button>}
         </div>
         <div style={{display:"flex",alignItems:"center",gap:6,flexWrap:"wrap",justifyContent:"flex-start",flex:"0 1 auto",maxWidth:"100%"}}>{isAdmin&&<span style={{fontSize:10,fontWeight:700,whiteSpace:"nowrap",padding:"3px 6px",borderRadius:4,border:"1px solid "+(d.review_status==="APPROVED"?"#abefc6":d.review_status==="NOT_APPROVED"?"#fecdca":"#d0d5dd"),background:d.review_status==="APPROVED"?"#ecfdf3":d.review_status==="NOT_APPROVED"?"#fef3f2":"#f8fafc",color:d.review_status==="APPROVED"?"#027a48":d.review_status==="NOT_APPROVED"?"#b42318":"#475467"}}>{d.review_status==="APPROVED"?"Approved":d.review_status==="NOT_APPROVED"?"Not Approved":"Pending"}</span>}{canUploadDocs&&renamingDocumentId!==d.id&&<button type="button" className="textbutton" disabled={busy} onClick={()=>{setRenamingDocumentId(d.id);setDocumentNameDraft(d.document_name||"")}}>Rename</button>}{canDeleteDocuments&&<button type="button" className="textbutton danger" disabled={busy} onClick={()=>deleteListingDocument(d)}><Trash2 size={13}/> Delete</button>}</div>
        </div>)}
       </div>
      </div>}
      {canUploadDocs&&<div style={{display:"grid",gridTemplateColumns:"minmax(150px,1fr) minmax(160px,1.4fr) auto",gap:7,alignItems:"end",marginTop:9}}><label style={labelStyle}>Document type<select style={fieldStyle} value={uploadType} onChange={e=>setUploadType(e.target.value)}>{allListingRequirements.map(r=><option key={r.code} value={r.code}>{r.label}</option>)}</select></label><label style={labelStyle}>Choose file(s)<input style={fieldStyle} type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.tif,.tiff,.doc,.docx" disabled={!selected&&!newListing} onChange={e=>{const files=Array.from(e.target.files||[]);setFileBatch(files);setFileNameDrafts(files.map(f=>f.name.replace(/\.[^.]+$/,"")));setSplitPreview(null);setMessage("");}}/></label><button className="secondary" type="button" disabled={busy||splitting||!fileBatch.length||!requirements.length} onClick={uploadFiles}><Upload size={14}/>{splitting?"Splitting…":!selected?(autoSplit?"Save & Prepare Split":"Save & Upload"):autoSplit?"Prepare / Split":"Upload"}</button></div>}
      {canUploadDocs&&uploadType==="OTHER"&&fileBatch.length>0&&!splitPreview&&<div style={{marginTop:9,padding:10,border:"1px solid #d0d5dd",borderRadius:7,display:"grid",gap:8}}><strong style={{fontSize:12}}>Name each supporting document before upload</strong><p className="muted" style={{fontSize:11,margin:0}}>These names will appear in the listing document list. The original file contents are not changed.</p>{fileBatch.map((file,i)=><label key={i} style={labelStyle}>{file.name}<input style={fieldStyle} value={fileNameDrafts[i]??file.name.replace(/\.[^.]+$/,"")} maxLength={180} onChange={e=>setFileNameDrafts(old=>fileBatch.map((_,j)=>j===i?e.target.value:(old[j]??fileBatch[j].name.replace(/\.[^.]+$/,""))))} placeholder="Enter a document name"/></label>)}</div>}
      {splitPreview&&<div style={{marginTop:10,padding:10,border:"1px solid #d0d5dd",borderRadius:7,display:"grid",gap:8}}><div><b style={{fontSize:13}}>Review split documents ({splitPreview.length})</b><p className="muted" style={{fontSize:11,margin:"3px 0 0"}}>Confirm each document type before uploading. Low-confidence matches need manual review.</p></div>{splitPreview.map((item,i)=><div key={i} style={{display:"grid",gridTemplateColumns:"minmax(0,1.2fr) minmax(150px,1fr) minmax(145px,0.8fr) auto",gap:7,alignItems:"end"}}><div style={{minWidth:0,display:"grid",gap:4}}>{item.document_type==="OTHER"?<label style={labelStyle}>Supporting document name<input style={fieldStyle} value={item.document_name||""} maxLength={180} onChange={e=>setSplitPreview(old=>old.map((x,j)=>j===i?{...x,document_name:e.target.value}:x))} placeholder="Enter a document name"/></label>:<span style={{fontSize:11,overflowWrap:"anywhere"}}>{item.document_name}</span>}<small className="muted" style={{display:"block"}}>{item.sourceFile?"Choose page range (1–"+item.totalPages+")":"Page(s): "+item.pages}{item.needsReview?" · Review classification":""}</small></div><select aria-label={"Document type for "+item.document_name} style={fieldStyle} value={item.document_type} onChange={e=>setSplitPreview(old=>old.map((x,j)=>j===i?{...x,document_type:e.target.value,needsReview:false}:x))}>{allListingRequirements.map(r=><option key={r.code} value={r.code}>{r.label}</option>)}</select>{item.sourceFile?<div style={{display:"flex",gap:5}}><label style={labelStyle}>From<input aria-label={"First page for "+item.document_name} type="number" min="1" max={item.totalPages} style={fieldStyle} value={item.startPage} onChange={e=>setSplitPreview(old=>old.map((x,j)=>j===i?{...x,startPage:e.target.value,pages:e.target.value+"–"+x.endPage}:x))}/></label><label style={labelStyle}>To<input aria-label={"Last page for "+item.document_name} type="number" min="1" max={item.totalPages} style={fieldStyle} value={item.endPage} onChange={e=>setSplitPreview(old=>old.map((x,j)=>j===i?{...x,endPage:e.target.value,pages:x.startPage+"–"+e.target.value}:x))}/></label></div>:<span/>}<button type="button" className="textbutton" onClick={()=>setSplitPreview(old=>old.filter((_,j)=>j!==i))}>Remove</button></div>)}<div style={{display:"flex",gap:7,flexWrap:"wrap"}}><button type="button" className="secondary" onClick={()=>{const source=splitPreview.find(x=>x.sourceFile);if(!source)return;const name=source.sourceFile.name.replace(/\.pdf$/i,"")+" - pages 1-1.pdf";setSplitPreview(old=>[...old,{...source,file:new File([source.file],name,{type:"application/pdf"}),document_name:name,startPage:1,endPage:1,pages:"1–1",document_type:uploadType,needsReview:true}])}}>+ Add document page range</button><button type="button" className="primary" disabled={busy||!splitPreview.length} onClick={uploadFiles}><Upload size={14}/> Upload reviewed documents</button><button type="button" className="secondary" onClick={()=>setSplitPreview(null)}>Cancel review</button></div></div>}
      {!requirements.length&&<p className="muted" style={{fontSize:12}}>No Listing-side document types are configured. Open Settings → Trade & Listing Documents Requirements → Listing and enable the document types.</p>}
      
     </div></div>}
     {isAdmin&&selected&&<ListingExpensesPanel listingId={selected.id} listingStatus={selected.status}/>}
     {selected&&<PropertyDepositCommunicationHistory listingId={selected.id} propertyAddress={[selected.property_address,selected.unit_number?"Unit "+selected.unit_number:"",selected.city,selected.province,selected.postal_code].filter(Boolean).join(", ")} adminMode={isAdmin}/>}
     {selected&&<section style={{marginTop:14,padding:14,border:"1px solid #d0d5dd",borderRadius:8,background:"#fff"}}>{depositError&&<div className="notice" role="alert" style={{marginBottom:10,borderColor:"#fda29b",color:"#b42318",background:"#fef3f2"}}><AlertCircle size={15}/><span>{depositError}</span></div>}<div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,flexWrap:"wrap"}}><div><h3 style={{fontSize:15,margin:"0 0 4px"}}>Deposit History</h3><p className="muted" style={{fontSize:11,margin:0}}>Previously recorded listing deposits. View or reprint a saved receipt without recording another deposit.</p></div><button type="button" className="secondary" disabled={depositHistoryLoading} onClick={()=>loadDepositHistory(selected.id)}><RefreshCw size={14}/>{depositHistoryLoading?"Loading…":"Refresh"}</button></div>{depositHistoryError&&<div className="notice" role="alert" style={{marginTop:10}}><AlertCircle size={15}/>{depositHistoryError}</div>}{depositHistoryLoading&&!depositHistory.length?<p className="muted" style={{fontSize:12,marginTop:10}}>Loading deposit history…</p>:!depositHistory.length?<p className="muted" style={{fontSize:12,marginTop:10}}>No saved deposit receipts found for this listing.</p>:<div style={{overflowX:"auto",marginTop:10}}><table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}><thead><tr style={{textAlign:"left",background:"#f8fafc"}}>{["Date","Receipt / Transaction","Received From","Amount","Attachment","Approval","Trust Status",""].map(h=><th key={h} style={{padding:"8px 7px",borderBottom:"1px solid #d0d5dd",whiteSpace:"nowrap"}}>{h}</th>)}</tr></thead><tbody>{depositHistory.map(item=><tr key={item.transaction_id}><td style={{padding:"8px 7px",borderBottom:"1px solid #eaecf0",whiteSpace:"nowrap"}}>{item.deposit_date||"—"}</td><td style={{padding:"8px 7px",borderBottom:"1px solid #eaecf0"}}><b>{item.receipt_number}</b><div className="muted">{item.transaction_number}</div></td><td style={{padding:"8px 7px",borderBottom:"1px solid #eaecf0"}}>{item.received_from||"—"}</td><td style={{padding:"8px 7px",borderBottom:"1px solid #eaecf0",whiteSpace:"nowrap"}}>{Number(item.amount||0).toLocaleString("en-CA",{style:"currency",currency:"CAD"})}</td><td style={{padding:"8px 7px",borderBottom:"1px solid #eaecf0",whiteSpace:"nowrap"}}>{item.receipt_attachment_path?<button type="button" className="secondary" onClick={async()=>{setDepositError("");const{data,error}=await supabase.storage.from("dv-trade-documents").createSignedUrl(item.receipt_attachment_path,300);if(error){setDepositError("Could not preview attachment: "+error.message);return}if(data?.signedUrl)window.open(data.signedUrl,"_blank","noopener,noreferrer");else setDepositError("Could not create an attachment preview link.")}} title={item.receipt_attachment_name||"Preview attachment"}><Paperclip size={13}/>{item.receipt_attachment_name||"Preview file"}</button>:<span className="muted">—</span>}</td><td style={{padding:"8px 7px",borderBottom:"1px solid #eaecf0",whiteSpace:"nowrap"}}><span style={{fontWeight:700,color:item.approval_status==="APPROVED"?"#027a48":item.approval_status==="REJECTED"?"#b42318":"#b54708"}}>{item.approval_status==="APPROVED"?"Approved":item.approval_status==="REJECTED"?"Rejected":"Pending Admin Approval"}</span>{item.approved_at&&<div className="muted">Approved {new Date(item.approved_at).toLocaleString()}</div>}{item.rejection_reason&&<div className="muted" title={item.rejection_reason}>{item.rejection_reason}</div>}</td><td style={{padding:"8px 7px",borderBottom:"1px solid #eaecf0"}}><span style={{fontWeight:700,color:item.posted?"#027a48":"#b54708"}}>{item.posted?"Posted to trust ledger":"Not confirmed posted"}</span></td><td style={{padding:"8px 7px",borderBottom:"1px solid #eaecf0",textAlign:"right"}}><div style={{display:"flex",gap:6,justifyContent:"flex-end"}}>{item.approval_status!=="APPROVED"||["ADMIN","SUPERADMIN"].includes(receiptIssuerProfile.role)?<button type="button" className="secondary" onClick={()=>editExistingDeposit(item)}><Pencil size={13}/> Edit / Attach Proof</button>:<span className="muted" style={{fontSize:11}}>Locked</span>}{["ADMIN","SUPERADMIN"].includes(receiptIssuerProfile.role)&&item.approval_status!=="APPROVED"&&<><button type="button" className="secondary" onClick={()=>reviewListingDepositReceipt(item,"approve_deposit_receipt")}>Approve</button><button type="button" className="secondary" onClick={()=>reviewListingDepositReceipt(item,"reject_deposit_receipt")}>Reject</button></>}<button type="button" className="secondary" onClick={()=>openExistingDepositReceipt(item)}><Printer size={13}/> View / Reprint</button>{["ADMIN","SUPERADMIN","MANAGER","STAFF"].includes(receiptIssuerProfile.role)&&item.approval_status==="APPROVED"&&<button type="button" className="secondary" disabled={depositEmailBusy} onClick={()=>openDepositReceiptEmail(item)}><Mail size={13}/>{depositEmailBusy?"Sending…":"Email Receipt"}</button>}</div></td></tr>)}</tbody></table></div>}
  <h3 style={{marginTop:20}}>Deposit receipt email history</h3>
  {depositEmailLogs.length===0?<p className="muted" style={{fontSize:12}}>No deposit receipt emails have been sent for this property.</p>:<div style={{overflowX:"auto"}}><table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}><thead><tr style={{textAlign:"left",background:"#f8fafc"}}>{["Date","Recipient","Sent By","Status","Details"].map(h=><th key={h} style={{padding:"8px 7px",borderBottom:"1px solid #d0d5dd"}}>{h}</th>)}</tr></thead><tbody>{depositEmailLogs.map(log=><tr key={log.id}><td style={{padding:"8px 7px",borderBottom:"1px solid #eaecf0",whiteSpace:"nowrap"}}>{log.sent_at?new Date(log.sent_at).toLocaleString():new Date(log.created_at).toLocaleString()}</td><td style={{padding:"8px 7px",borderBottom:"1px solid #eaecf0"}}>{log.recipient_email}</td><td style={{padding:"8px 7px",borderBottom:"1px solid #eaecf0"}}>{log.sent_by_email||"—"}</td><td style={{padding:"8px 7px",borderBottom:"1px solid #eaecf0",fontWeight:700,color:log.status==="SENT"?"#027a48":log.status==="FAILED"?"#b42318":"#b54708"}}>{log.status}</td><td style={{padding:"8px 7px",borderBottom:"1px solid #eaecf0"}}>{log.error_message||log.attachment_name||"—"}</td></tr>)}</tbody></table></div>}
 </section>}{activeTab==="PROPERTY"&&<div className="listing-property-tab-secondary">
     {!isAdmin&&selected&&["APPROVED","APPROVED_WITH_CHANGES","PUBLISHED"].includes(selected.status)&&<div style={{marginTop:14,paddingTop:12,borderTop:"1px solid #eaecf0"}}><h3 style={{fontSize:14,margin:"0 0 6px"}}>Request a Listing Change</h3><p className="muted" style={{fontSize:11,margin:"0 0 8px"}}>Approved listing details are locked. If a correction or change is needed, send a request to the admin team. You can still upload supporting documents above using the configured document types, such as a price change amendment, suspension, or cancellation.</p><label style={labelStyle}>Describe the requested change<textarea rows={3} style={fieldStyle} value={requestText} onChange={e=>setRequestText(e.target.value)} placeholder="Explain what needs to be changed and why..."/></label><button type="button" className="primary" disabled={busy||!requestText.trim()} style={{marginTop:8}} onClick={submitChangeRequest}>Send Change Request to Admin</button>{changeRequests.length>0&&<div style={{display:"grid",gap:7,marginTop:12}}><b style={{fontSize:12}}>Previous requests</b>{changeRequests.map(r=><div key={r.id} style={{border:"1px solid #eaecf0",borderRadius:6,padding:8}}><div style={{fontSize:12}}>{r.request_text}</div><small className="muted">{r.status==="COMPLETED"?"Handled":"Pending admin review"} · {new Date(r.created_at).toLocaleString()}</small></div>)}</div>}</div>}
{isAdmin&&selected&&<div style={{marginTop:14,paddingTop:12,borderTop:"1px solid #eaecf0"}}>{(String(selected.admin_notes||"").trim()||selected.status==="APPROVED_WITH_CHANGES")&&<div style={{display:"flex",justifyContent:"flex-end",marginBottom:10}}><button type="button" className="secondary" disabled={busy} onClick={clearListingAdminAttention}><CheckCircle2 size={14}/> Clear Admin Attention</button></div>}{(selected.status==="APPROVED_WITH_CHANGES"||(selected.status==="PUBLISHED"&&!!String(selected.admin_notes||"").trim()))&&<div role="alert" style={{marginBottom:12,padding:"10px 12px",border:"2px solid #fdb022",borderRadius:7,background:"#fffaeb",color:"#92400e"}}><strong>⚠ MINOR CHANGES — ADMIN FOLLOW-UP REQUIRED</strong><div style={{marginTop:5,fontSize:12,whiteSpace:"pre-wrap"}}>{String(selected.admin_notes||"No concern details entered. Open listing and add review notes.").trim()}</div></div>}{["APPROVED","APPROVED_WITH_CHANGES","PUBLISHED"].includes(selected.status)?<><h3 style={{fontSize:14,margin:"0 0 8px"}}>Admin MLS Publication</h3><p className="muted" style={{fontSize:12,margin:"0 0 10px"}}>{selected.status==="PUBLISHED"?"This listing has been marked Published.":selected.status==="APPROVED_WITH_CHANGES"?"Paperwork is approved with minor corrections noted. You may publish to REALM MLS while tracking the required minor changes in Review notes.":"Paperwork is approved. The admin team must now enter this listing in REALM MLS. After REALM assigns the MLS number, record it here and mark the listing Published."}</p><label style={{display:"flex",alignItems:"center",gap:8,fontSize:13,fontWeight:700,marginBottom:8}}><input type="checkbox" checked={exclusiveListing} disabled={selected.status==="PUBLISHED"} onChange={e=>{setExclusiveListing(e.target.checked);if(e.target.checked)setMlsNumber("");}} style={{width:16,height:16,accentColor:"#9e8556"}}/> Exclusive Listing (MLS number not required)</label><label style={labelStyle}>REALM MLS number<input disabled={selected.status==="PUBLISHED"||exclusiveListing} required={!exclusiveListing&&selected.status!=="PUBLISHED"} style={fieldStyle} value={mlsNumber} onChange={e=>setMlsNumber(e.target.value)} placeholder={exclusiveListing?"Not required for exclusive listings":"Enter MLS number after REALM entry"}/></label><div style={{display:"flex",gap:7,flexWrap:"wrap",marginTop:10}}>{selected.status!=="PUBLISHED"&&<button className="primary" type="button" disabled={busy||(!exclusiveListing&&!mlsNumber.trim())} onClick={()=>adminUpdate("PUBLISHED")}>Mark Published</button>}</div></>:<><h3 style={{fontSize:14,margin:"0 0 8px"}}>Admin Paperwork Review</h3><label style={labelStyle}>Review notes<textarea rows={2} style={fieldStyle} value={adminNotes} onChange={e=>setAdminNotes(e.target.value)}/></label><div style={{display:"flex",gap:7,flexWrap:"wrap",marginTop:10}}><button className="secondary" type="button" disabled={busy} onClick={()=>adminUpdate("NEEDS_CHANGES")}>Request Changes (Hold MLS)</button><button className="secondary" type="button" disabled={busy} onClick={()=>adminUpdate("APPROVED_WITH_CHANGES")}><CheckCircle2 size={14}/> Approve with Minor Changes (Allow MLS)</button><button className="primary" type="button" disabled={busy} onClick={()=>adminUpdate("APPROVED")}><CheckCircle2 size={14}/> Approve Paperwork</button></div><p className="muted" style={{fontSize:11}}>Once approved, this panel changes to the admin MLS publication step. The admin team is responsible for entering the listing into REALM MLS and recording the assigned MLS number.</p></>}</div>}
     </div>}
    </>
   </section>}
  </div>
  {depositEmailDialog&&<div className="overlay" role="dialog" aria-modal="true" aria-label="Email deposit receipt"><div className="modal" style={{maxWidth:620}}><div className="modalhead"><h2>Email Deposit Receipt</h2><button type="button" className="iconbtn" onClick={()=>setDepositEmailDialog(false)}>×</button></div><div style={{padding:16,display:"grid",gap:12}}><p className="muted" style={{margin:0}}>Only agents assigned to this listing are shown. All listing agents with email addresses are selected by default. You can add other email addresses below.</p><div><strong style={{fontSize:12}}>Listing agent(s)</strong><div style={{marginTop:6,maxHeight:220,overflowY:"auto",border:"1px solid #d0d5dd",borderRadius:6,padding:8,display:"grid",gap:7}}>{agents.filter(a=>[selected?.agent_id,...(Array.isArray(selected?.additional_agent_ids)?selected.additional_agent_ids:[])].filter(Boolean).some(id=>String(id)===String(a.id))&&String(a.email||"").trim()).map(a=><label key={a.id} style={{display:"flex",alignItems:"center",gap:8,fontSize:12,fontWeight:500}}><input type="checkbox" checked={depositEmailAgentIds.includes(String(a.id))} onChange={e=>setDepositEmailAgentIds(current=>e.target.checked?[...new Set([...current,String(a.id)])]:current.filter(id=>id!==String(a.id)))}/><span>{[a.first_name,a.last_name].filter(Boolean).join(" ")} <span className="muted">— {a.email}</span></span></label>)}{!agents.some(a=>[selected?.agent_id,...(Array.isArray(selected?.additional_agent_ids)?selected.additional_agent_ids:[])].filter(Boolean).some(id=>String(id)===String(a.id))&&String(a.email||"").trim())&&<span className="muted" style={{fontSize:12}}>No assigned listing agents have an email address on file. Add another email below.</span>}</div></div><label style={labelStyle}>Additional email address(es)<textarea rows={3} style={fieldStyle} value={depositEmailExtraRecipients} onChange={e=>setDepositEmailExtraRecipients(e.target.value)} placeholder="other@example.com, lawyer@example.ca"/></label><div className="muted" style={{fontSize:11}}>Selected agents: {depositEmailAgentIds.length} · Other email addresses can be separated by commas or new lines.</div><div className="modalactions"><button type="button" className="secondary" disabled={depositEmailBusy} onClick={()=>setDepositEmailDialog(false)}>Cancel</button><button type="button" className="primary" disabled={depositEmailBusy||(!depositEmailAgentIds.length&&!depositEmailExtraRecipients.trim())} onClick={emailListingDepositReceipt}><Mail size={15}/>{depositEmailBusy?"Sending…":"Send Receipt"}</button></div></div></div></div>}
  {depositOpen&&<div className="overlay" role="dialog" aria-modal="true" aria-label="Receive listing deposit"><div className="modal tx-modal" style={{maxWidth:760}}><div className="modalhead"><h2>{depositReceipt?"Deposit Receipt Ready":"Receive Listing Deposit"}</h2><button type="button" className="iconbtn" onClick={()=>setDepositOpen(false)}>×</button></div>{depositReceipt?<div style={{padding:16,display:"grid",gap:12}}><div className="notice"><AlertCircle size={17}/> Deposit has been posted to the Real Estate Trust ledger. This receipt is pending Admin approval and is locked from official printing until approved.</div><div style={{border:"1px solid #d0d5dd",borderRadius:8,padding:14,display:"grid",gap:8}}><strong>Receipt {depositReceipt.receipt_number}</strong><div>{depositReceipt.property_address}</div><div>Received from: <b>{depositReceipt.received_from}</b></div><div>Amount: <b>{Number(depositReceipt.amount).toLocaleString("en-CA",{style:"currency",currency:"CAD"})}</b></div><div>Date: {depositReceipt.date}</div><div>Trust account: {depositReceipt.bank_name}</div><div>Payment: {String(depositReceipt.payment_type||"").replaceAll("_"," ")}{depositReceipt.reference_number?" · Ref "+depositReceipt.reference_number:""}</div></div><div className="modalactions"><button type="button" className="secondary" onClick={()=>setDepositOpen(false)}>Close</button><button type="button" className="primary" disabled={depositReceipt.approval_status!=="APPROVED"&&receiptIssuerProfile.role!=="SUPERADMIN"&&!(String(depositReceipt.approval_status||"PENDING").toUpperCase()==="PENDING"&&canPrintPendingDepositReceipt)} onClick={printListingDepositReceipt}><Printer size={15}/> {String(depositReceipt.approval_status||"PENDING").toUpperCase()==="PENDING"?"Print Pending Receipt":"Print Deposit Receipt"}</button></div></div>:<form onSubmit={e=>{e.preventDefault();recordListingDeposit()}} style={{padding:16,display:"grid",gap:12}}><div className="notice"><AlertCircle size={16}/> This will create or link the listing transaction and post the received funds to Real Estate Trust. Only issue the receipt after successful posting.</div><div style={{border:"1px solid #eaecf0",borderRadius:7,padding:10,fontSize:12}}><b>{selected?.property_address||"Listing"}</b><div className="muted">{[selected?.unit_number?"Unit "+selected.unit_number:"",selected?.city,selected?.province,selected?.postal_code].filter(Boolean).join(", ")}</div><div className="muted">Listing agent: {[agents.find(a=>a.id===selected?.agent_id)?.first_name,agents.find(a=>a.id===selected?.agent_id)?.last_name].filter(Boolean).join(" ")||"—"}</div></div>{depositError&&<div className="notice" role="alert" style={{borderColor:"#fda29b",color:"#b42318"}}><AlertCircle size={16}/> {depositError}</div>}<div className="tx-grid"><label style={labelStyle}>Deposit amount (CAD) *<MoneyInput min="0.01" step="0.01" required value={depositForm.amount} onChange={e=>setDepositForm(f=>({...f,amount:e.target.value}))}/></label><label style={labelStyle}>Date received *<input type="date" required style={fieldStyle} value={depositForm.date} onChange={e=>setDepositForm(f=>({...f,date:e.target.value}))}/></label><label style={labelStyle}>Received from (payer) *<input required style={fieldStyle} value={depositForm.received_from} onChange={e=>setDepositForm(f=>({...f,received_from:e.target.value}))} placeholder="Buyer / tenant name"/></label><label style={labelStyle}>Payment method *<select required style={fieldStyle} value={depositForm.payment_type} onChange={e=>setDepositForm(f=>({...f,payment_type:e.target.value}))}><option value="CHEQUE">Cheque</option><option value="BANK_DRAFT">Bank draft</option><option value="WIRE">Wire / EFT</option><option value="DIRECT_TO_ACCOUNT">Direct to account</option><option value="CASH">Cash</option><option value="OTHER">Other</option></select></label><label style={labelStyle}>Cheque / payment reference<input style={fieldStyle} value={depositForm.reference_number} onChange={e=>setDepositForm(f=>({...f,reference_number:e.target.value}))} placeholder="Cheque number or transfer reference"/></label><label style={labelStyle}>Supporting receipt / bank draft (PDF or image){depositEditMode&&depositHistory.find(x=>x.id===depositEditingId)?.receipt_attachment_path&&!depositRemoveExistingAttachment&&<div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap",padding:"8px 10px",margin:"5px 0",border:"1px solid #d0d5dd",borderRadius:6}}><span style={{fontSize:12}}>Existing file: <b>{depositHistory.find(x=>x.id===depositEditingId)?.receipt_attachment_name||"Uploaded attachment"}</b></span><button type="button" className="secondary" onClick={()=>{setDepositRemoveExistingAttachment(true);setDepositAttachment(null)}}>Remove existing file</button></div>}{depositEditMode&&depositRemoveExistingAttachment&&<div className="notice" style={{margin:"5px 0"}}>Existing attachment will be deleted when you save. Choose a replacement file below if needed.<button type="button" className="secondary" onClick={()=>setDepositRemoveExistingAttachment(false)}>Keep existing file</button></div>}<input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp" style={fieldStyle} onChange={e=>setDepositAttachment(e.target.files?.[0]||null)}/>{depositAttachment&&<small className="muted">Selected replacement: {depositAttachment.name}</small>}</label>{depositProofFiles.length>0&&<label style={labelStyle}>Use buyer’s agent uploaded proof for this official receipt<select style={fieldStyle} value={depositProofId} onChange={e=>setDepositProofId(e.target.value)}><option value="">Do not attach an uploaded proof</option>{depositProofFiles.map(file=><option key={file.id} value={file.id}>{file.file_name} · {new Date(file.uploaded_at).toLocaleDateString()}</option>)}</select></label>}<label style={labelStyle}>Real Estate Trust account *<select required style={fieldStyle} value={depositForm.trust_bank_account_id} onChange={e=>setDepositForm(f=>({...f,trust_bank_account_id:e.target.value}))}><option value="">Select Trust account</option>{depositBanks.map(b=><option key={b.id} value={b.id}>{b.name}{b.account_number_last4?" · ending "+b.account_number_last4:""}</option>)}</select></label></div>{!depositBanks.length&&<div className="notice" role="alert"><AlertCircle size={16}/> No active Real Estate Trust bank account was found. Set one up in Banking & Reconciliation before receiving a deposit.</div>}<div className="modalactions"><button type="button" className="secondary" disabled={depositSaving} onClick={()=>setDepositOpen(false)}>Cancel</button>{depositEditMode?<button type="button" className="primary" disabled={depositSaving||!depositBanks.length} onClick={saveDepositCorrection}><Save size={15}/>{depositSaving?"Saving…":"Save Receipt Changes"}</button>:<button type="submit" className="primary" disabled={depositSaving||!depositBanks.length}><Save size={15}/>{depositSaving?"Recording Deposit…":"Record Deposit"}</button>}</div></form>}</div></div>}
 </div>
}
export function AgentListingsWorkspace({user,agentId}){
 useEffect(()=>{try{window.sessionStorage.setItem("dv-agent-workspace-mode","LISTINGS")}catch{}},[]);
 return <div><div className="tx-tabs" style={{display:"flex",gap:6,padding:"8px 12px",flexWrap:"wrap"}}><button type="button" className="active">Listings</button></div><Listings user={user} agentId={agentId}/></div>
}
