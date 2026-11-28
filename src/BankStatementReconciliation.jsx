import { useCallback, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
import { FileUp, RefreshCw, CheckCircle2, AlertCircle, Link2, FileText } from "lucide-react";

const money = value => new Intl.NumberFormat("en-CA",{style:"currency",currency:"CAD"}).format(Number(value||0));
const clean = value => String(value ?? "").trim();
const amount = value => {
  if (typeof value === "number") return Math.round(value * 100) / 100;
  const raw = clean(value);
  if (!raw) return 0;
  const negative = /^\(.*\)$/.test(raw) || raw.startsWith("-");
  const n = Number(raw.replace(/[,$\s()]/g,"").replace(/[^0-9.-]/g,""));
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.abs(n) * 100) / 100 * (negative ? -1 : 1);
};
const dateValue = value => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0,10);
  if (typeof value === "number" && value > 20000 && value < 80000) {
    const d = XLSX.SSF.parse_date_code(value);
    return d ? [d.y,String(d.m).padStart(2,"0"),String(d.d).padStart(2,"0")].join("-") : "";
  }
  const s = clean(value);
  if (/^\d{4}-\d{1,2}-\d{1,2}/.test(s)) return s.slice(0,10);
  const m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (!m) return "";
  let year = Number(m[3]); if (year < 100) year += year < 50 ? 2000 : 1900;
  // Canadian bank exports commonly use MM/DD/YYYY; retain ISO where supplied.
  return [year,String(m[1]).padStart(2,"0"),String(m[2]).padStart(2,"0")].join("-");
};
const signedRow = (row, headers) => {
  const find = patterns => headers.findIndex(h => patterns.some(p => p.test(clean(h).toLowerCase())));
  const dateCol=find([/^date$/, /transaction date/, /posting date/]);
  const descCol=find([/description/, /details/, /transaction/, /payee/, /merchant/]);
  const refCol=find([/reference/, /cheque/, /check number/, /trace/]);
  const debitCol=find([/debit/, /withdrawal/, /money out/, /paid out/]);
  const creditCol=find([/credit/, /deposit/, /money in/, /paid in/]);
  const amountCol=find([/^amount$/, /transaction amount/]);
  const typeCol=find([/type/, /debit.?credit/]);
  const date=dateValue(row[dateCol]);
  const description=clean(row[descCol]) || "Bank statement transaction";
  const reference=refCol>=0?clean(row[refCol]):"";
  let debit=debitCol>=0?Math.abs(amount(row[debitCol])):0;
  let credit=creditCol>=0?Math.abs(amount(row[creditCol])):0;
  let signed=0;
  if (debitCol>=0 || creditCol>=0) signed=credit-debit;
  else if (amountCol>=0) {
    signed=amount(row[amountCol]);
    const kind=typeCol>=0?clean(row[typeCol]).toLowerCase():"";
    if (signed>0 && /(debit|withdraw|payment|cheque|check|fee|purchase)/.test(kind)) signed=-signed;
    if (signed<0) debit=Math.abs(signed); else credit=signed;
  }
  if (!date || !signed || !description) return null;
  return {transaction_date:date,description,reference:reference||null,debit_amount:debit,credit_amount:credit,amount:Math.round(signed*100)/100};
};
const monthMap={JAN:1,FEB:2,MAR:3,APR:4,MAY:5,JUN:6,JUL:7,AUG:8,SEP:9,OCT:10,NOV:11,DEC:12};
const parseBankDate=(token,yearHint)=>{
  const iso=dateValue(token);
  if(iso)return iso;
  const m=clean(token).toUpperCase().match(/^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s*(\d{1,2})(?:\/(\d{2,4}))?$/);
  if(!m)return "";
  let year=m[3]?Number(m[3]):Number(yearHint);
  if(year<100)year+=2000;
  const month=monthMap[m[1]],day=Number(m[2]);
  const d=new Date(year,month-1,day);
  return d.getFullYear()===year&&d.getMonth()===month-1&&d.getDate()===day?[year,String(month).padStart(2,"0"),String(day).padStart(2,"0")].join("-"):"";
};
async function parseFile(file) {
  const ext=file.name.split(".").pop().toLowerCase();
  if(ext==="pdf"){
    const pdf=await pdfjsLib.getDocument({data:await file.arrayBuffer()}).promise;
    const pageLines=[];
    for(let pageNo=1;pageNo<=pdf.numPages;pageNo++){
      const page=await pdf.getPage(pageNo),content=await page.getTextContent(),groups=[];
      for(const item of content.items){
        if(!item.str?.trim())continue;
        const x=Number(item.transform?.[4]||0),y=Number(item.transform?.[5]||0);
        let group=groups.find(g=>Math.abs(g.y-y)<=2.2);
        if(!group){group={y,items:[]};groups.push(group);}
        group.items.push({x,text:clean(item.str)});
      }
      pageLines.push(...groups.sort((a,b)=>b.y-a.y).map(g=>g.items.sort((a,b)=>a.x-b.x)));
    }
    const allText=pageLines.map(line=>line.map(x=>x.text).join(" ")).join("\n");
    const periodMatch=allText.match(/(?:STATEMENT\s+FROM\s*[-–]\s*TO\s*)?((?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s*\d{1,2}\s*\/\s*\d{2,4})\s*[-–]\s*((?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s*\d{1,2}\s*\/\s*\d{2,4})/i);
    if(!periodMatch)throw new Error("I couldn't read the statement period from this file. Please upload the original bank PDF or a bank-exported Excel/CSV statement.");
    const periodStart=parseBankDate(periodMatch[1]);
    const periodEnd=parseBankDate(periodMatch[2]);
    if(!periodStart||!periodEnd||periodStart>periodEnd)throw new Error("The statement dates could not be interpreted safely. No statement was uploaded.");
    const openingLine=pageLines.find(line=>line.map(x=>x.text).join(" ").toUpperCase().includes("BALANCE FORWARD"));
    const openingText=openingLine?.map(x=>x.text).join(" ")||"";
    const openingNumbers=[...openingText.matchAll(/\(?-?\$?\d[\d,]*\.\d{2}\)?/g)];
    if(!openingNumbers.length)throw new Error("I found the statement period but couldn't read its opening balance. No statement was uploaded.");
    const openingBalance=Math.abs(amount(openingNumbers[openingNumbers.length-1][0]));
    const rows=[];
    const monthPattern=/^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s*\d{1,2}$/i;
    for(const line of pageLines){
      const dateItem=line.find(x=>monthPattern.test(x.text)&&x.x>=380&&x.x<470);
      if(!dateItem)continue;
      const transactionDate=parseBankDate(dateItem.text,periodEnd.slice(0,4));
      if(!transactionDate||transactionDate<periodStart||transactionDate>periodEnd)continue;
      const description=line.filter(x=>x.x>=45&&x.x<205).map(x=>x.text).join(" ").replace(/\s+/g," ").trim();
      const debitItem=line.find(x=>x.x>=205&&x.x<305&&/\d[\d,]*\.\d{2}/.test(x.text));
      const creditItem=line.find(x=>x.x>=305&&x.x<395&&/\d[\d,]*\.\d{2}/.test(x.text));
      const debit=debitItem?Math.abs(amount(debitItem.text)):0;
      const credit=creditItem?Math.abs(amount(creditItem.text)):0;
      if((debit>0)===(credit>0))continue;
      rows.push({transaction_date:transactionDate,description:description||"Bank transaction",reference:null,debit_amount:debit,credit_amount:credit,amount:Math.round((credit-debit)*100)/100});
    }
    if(!rows.length)throw new Error("The statement period and opening balance were found, but no transaction rows could be read. No statement was uploaded.");
    const lastTransactionLine=[...pageLines].reverse().find(line=>{
      const dateItem=line.find(x=>monthPattern.test(x.text)&&x.x>=380&&x.x<470);
      return dateItem&&parseBankDate(dateItem.text,periodEnd.slice(0,4))>=periodStart&&parseBankDate(dateItem.text,periodEnd.slice(0,4))<=periodEnd&&line.some(x=>x.x>=465&&/\d[\d,]*\.\d{2}/.test(x.text));
    });
    const balanceItem=lastTransactionLine?.filter(x=>x.x>=465&&/\d[\d,]*\.\d{2}/.test(x.text)).at(-1);
    const closingBalance=balanceItem?Math.abs(amount(balanceItem.text)):null;
    if(closingBalance===null)throw new Error("I found the transactions but couldn't verify the closing balance from the statement. No statement was uploaded.");
    const total=rows.reduce((sum,row)=>sum+row.amount,0);
    if(Math.abs(openingBalance+total-closingBalance)>0.01)throw new Error("The extracted transactions do not balance to the statement closing balance. Please check the PDF; no statement was uploaded.");
    return {metadata:{periodStart,periodEnd,openingBalance,closingBalance},rows};
  }
  if(ext==="csv"||ext==="xls"||ext==="xlsx"){
    const wb=XLSX.read(await file.arrayBuffer(),{type:"array",cellDates:true});
    const sheet=wb.Sheets[wb.SheetNames[0]];
    const grid=XLSX.utils.sheet_to_json(sheet,{header:1,defval:"",raw:true});
    const flat=grid.map(row=>row.map(clean).join(" ")).join("\n");
    const getMoney=patterns=>{
      for(const line of grid){
        const text=line.map(clean).join(" ");
        if(patterns.test(text)){
          const nums=[...text.matchAll(/\(?-?\$?\d[\d,]*\.\d{2}\)?/g)];
          if(nums.length)return Math.abs(amount(nums[nums.length-1][0]));
        }
      }
      return null;
    };
    const periodMatch=flat.match(/((?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}))\s*(?:to|[-–])\s*((?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}))/i);
    const headerIndex=grid.findIndex(row=>row.some(v=>/date/i.test(clean(v)))&&row.some(v=>/description|details|transaction|payee/i.test(clean(v))));
    if(headerIndex<0)throw new Error("Could not identify the transaction columns in this spreadsheet.");
    const headers=grid[headerIndex].map(clean);
    const rows=grid.slice(headerIndex+1).map(row=>signedRow(row,headers)).filter(Boolean);
    if(!rows.length)throw new Error("No transaction rows could be read from this spreadsheet.");
    const periodStart=periodMatch?dateValue(periodMatch[1]):rows.map(x=>x.transaction_date).sort()[0];
    const periodEnd=periodMatch?dateValue(periodMatch[2]):rows.map(x=>x.transaction_date).sort().at(-1);
    const openingBalance=getMoney(/opening\s+balance|beginning\s+balance|balance\s+forward/i);
    const closingBalance=getMoney(/closing\s+balance|ending\s+balance/i);
    if(!periodStart||!periodEnd||openingBalance===null||closingBalance===null)throw new Error("The spreadsheet must include statement start/end dates and labelled opening/closing balances. Export the complete statement rather than transactions only.");
    const total=rows.reduce((sum,row)=>sum+row.amount,0);
    if(Math.abs(openingBalance+total-closingBalance)>0.01)throw new Error("The extracted spreadsheet transactions do not balance to the closing balance. No statement was uploaded.");
    return {metadata:{periodStart,periodEnd,openingBalance,closingBalance},rows};
  }
  throw new Error("Supported statement formats are PDF, CSV, XLS and XLSX.");
}

export default function BankStatementReconciliation({supabase,banks=[],bookTransactions=[],onRefresh}) {
  const [canReconcile,setCanReconcile]=useState(false);
  const [accountId,setAccountId]=useState("");
  const [statementMeta,setStatementMeta]=useState(null);
  const [file,setFile]=useState(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [message,setMessage]=useState("");
  const [statements,setStatements]=useState([]);
  const [active,setActive]=useState(null);
  const [lines,setLines]=useState([]);
  const [lineBusy,setLineBusy]=useState("");
  const activeAccount=banks.find(x=>x.id===accountId);
  const refresh=useCallback(async()=>{
    if(!supabase)return;
    const {data,error}=await supabase.from("dv_accounting_bank_statements").select("*").order("created_at",{ascending:false}).limit(50);
    if(error){setError(error.message);return}
    setStatements(data||[]);
  },[supabase]);
  useEffect(()=>{
    let alive=true;
    (async()=>{
      if(!supabase)return;
      const {data:role}=await supabase.rpc("dv_accounting_current_user_role");
      const {data:permission}=await supabase.rpc("dv_accounting_has_permission_all_scope",{p_permission_code:"banking.reconcile"});
      if(alive)setCanReconcile(String(role||"").toUpperCase()==="SUPERADMIN"||permission===true);
      await refresh();
    })();
    return()=>{alive=false};
  },[supabase,refresh]);
  useEffect(()=>{if(!accountId&&banks.length)setAccountId(banks.find(x=>x.active!==false)?.id||"")},[banks,accountId]);
  async function openStatement(statement){
    setError("");setMessage("");setActive(statement);setLineBusy("load");
    const {data,error}=await supabase.from("dv_accounting_bank_statement_lines").select("*").eq("statement_id",statement.id).order("line_number");
    if(error)setError(error.message);else setLines(data||[]);
    setLineBusy("");
  }
  async function upload(){
    setError("");setMessage("");
    if(!canReconcile)return setError("You need banking reconciliation permission to upload statements.");
    if(!accountId)return setError("Select the bank account for this statement.");
    if(!file)return setError("Choose a bank statement file.");
    if(file.size>20*1024*1024)return setError("The statement file must be 20 MB or smaller.");
    setBusy(true);
    try{
      const parsed=await parseFile(file);
      const {periodStart,periodEnd,openingBalance,closingBalance}=parsed.metadata;
      setStatementMeta(parsed.metadata);
      const inPeriod=parsed.rows.filter(x=>x.transaction_date>=periodStart&&x.transaction_date<=periodEnd);
      if(!inPeriod.length)throw new Error("No transactions were found inside the statement period.");
      const digest=await crypto.subtle.digest("SHA-256",await file.arrayBuffer());
      const hash=[...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,"0")).join("");
      const id=crypto.randomUUID(),path=accountId+"/"+id+"/"+file.name.replace(/[^A-Za-z0-9._-]/g,"_");
      const ext=file.name.split(".").pop().toLowerCase();
      const mimeType=file.type||(ext==="pdf"?"application/pdf":ext==="csv"?"text/csv":ext==="xls"?"application/vnd.ms-excel":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      const {error:storageError}=await supabase.storage.from("dv-bank-statements").upload(path,file,{upsert:false,contentType:mimeType});
      if(storageError)throw storageError;
      const {data:userData}=await supabase.auth.getUser();
      const {data:statement,error:insertError}=await supabase.from("dv_accounting_bank_statements").insert({
        id,bank_account_id:accountId,period_start:periodStart,period_end:periodEnd,
        opening_balance:openingBalance,closing_balance:closingBalance,file_path:path,
        original_file_name:file.name,mime_type:mimeType,
        file_size:file.size,file_sha256:hash,status:"DRAFT",created_by:userData.user?.id||null
      }).select().single();
      if(insertError)throw insertError;
      const payload=inPeriod.map((row,index)=>({
        statement_id:id,line_number:index+1,...row,match_status:"UNMATCHED"
      }));
      const {data:saved,error:lineError}=await supabase.from("dv_accounting_bank_statement_lines").insert(payload).select("*");
      if(lineError)throw lineError;
      const candidates=bookTransactions.filter(x=>x.bank_account_id===accountId&&!x.reconciled&&x.transaction_date>=periodStart&&x.transaction_date<=periodEnd);
      const matchedIds=new Set();
      const updates=[];
      for(const line of saved||[]){
        const matches=candidates.filter(tx=>!matchedIds.has(tx.id)&&tx.transaction_date===line.transaction_date&&Math.abs(Number(tx.amount)-Number(line.amount))<=0.01);
        if(matches.length===1){matchedIds.add(matches[0].id);updates.push({id:line.id,matched_bank_transaction_id:matches[0].id,match_status:"MATCHED"});}
      }
      for(const item of updates){
        const {error:updateError}=await supabase.from("dv_accounting_bank_statement_lines").update({matched_bank_transaction_id:item.matched_bank_transaction_id,match_status:item.match_status}).eq("id",item.id);
        if(updateError)throw updateError;
      }
      setActive(statement);
      await openStatement(statement);
      setMessage("Statement uploaded. "+updates.length+" transaction(s) were matched automatically. Review every match before finalizing.");
      await refresh();
    }catch(e){setError(e?.message||"Could not upload or read the bank statement.");}
    finally{setBusy(false)}
  }
  async function setMatch(lineId,bankTxId){
    setLineBusy(lineId);setError("");
    const {error}=await supabase.from("dv_accounting_bank_statement_lines").update({
      matched_bank_transaction_id:bankTxId||null,match_status:bankTxId?"MATCHED":"UNMATCHED"
    }).eq("id",lineId);
    if(error)setError(error.message);
    else setLines(old=>old.map(x=>x.id===lineId?{...x,matched_bank_transaction_id:bankTxId||null,match_status:bankTxId?"MATCHED":"UNMATCHED"}:x));
    setLineBusy("");
  }
  const candidates=useMemo(()=>bookTransactions.filter(x=>x.bank_account_id===active?.bank_account_id&&!x.reconciled&&x.transaction_date<=active.period_end),[bookTransactions,active]);
  const matchedIds=new Set(lines.map(x=>x.matched_bank_transaction_id).filter(Boolean));
  const matchedCount=lines.filter(x=>x.match_status==="MATCHED"&&x.matched_bank_transaction_id).length;
  const unmatchedBook=candidates.filter(x=>!matchedIds.has(x.id));
  const outstanding=unmatchedBook.reduce((sum,x)=>sum+Number(x.amount||0),0);
  const adjustedBank=Number(active?.closing_balance||0)+outstanding;
  const bookBalance=Number(banks.find(x=>x.id===active?.bank_account_id)?.opening_balance||0)+bookTransactions.filter(x=>x.bank_account_id===active?.bank_account_id&&x.transaction_date<=active?.period_end).reduce((sum,x)=>sum+Number(x.amount||0),0);
  const difference=adjustedBank-bookBalance;
  async function finalize(){
    if(!active||!canReconcile)return;
    if(lines.length===0||matchedCount!==lines.length)return setError("Match every statement transaction before finalizing. Unmatched bank statement entries must first be recorded in the books.");
    if(!window.confirm("Finalize this reconciliation? Matched book transactions will be marked reconciled and the period will be locked. This does not create or change any accounting entries."))return;
    setBusy(true);setError("");setMessage("");
    try{
      const {data,error}=await supabase.rpc("dv_accounting_finalize_bank_statement",{p_statement_id:active.id});
      if(error)throw error;
      setMessage("Reconciliation completed. Bank and book balances agree after outstanding items.");
      setActive({...active,status:"RECONCILED"});
      await Promise.all([refresh(),onRefresh?.()]);
      const {data:updated}=await supabase.from("dv_accounting_bank_statement_lines").select("*").eq("statement_id",active.id).order("line_number");
      setLines(updated||[]);
    }catch(e){setError(e?.message||"Could not finalize reconciliation.");}
    finally{setBusy(false)}
  }
  async function downloadStatement(statement){
    const {data,error}=await supabase.storage.from("dv-bank-statements").createSignedUrl(statement.file_path,60);
    if(error){setError(error.message);return}
    window.open(data.signedUrl,"_blank","noopener,noreferrer");
  }
  const rowStyle={padding:"9px 10px",borderBottom:"1px solid #e5e7eb",verticalAlign:"middle"};
  return <section className="panel" style={{marginTop:14}}>
    <div className="paneltitle"><div><h2>Bank Statement Reconciliation</h2><p className="muted">Upload the bank statement, match each entry to the books, then finalize the reconciliation.</p></div><button type="button" className="secondary" onClick={refresh}><RefreshCw size={15}/> Refresh</button></div>
    {!canReconcile&&<div className="notice"><AlertCircle/> You can view statement history, but need banking reconciliation permission to upload or finalize.</div>}
    <div className="formgrid">
      <label>Bank account<select value={accountId} onChange={e=>setAccountId(e.target.value)}><option value="">Select bank account</option>{banks.filter(x=>x.active!==false).map(x=><option key={x.id} value={x.id}>{x.name} · {String(x.account_type||"").replaceAll("_"," ")}</option>)}</select></label>
      <label>Statement file<input type="file" accept=".pdf,.csv,.xls,.xlsx,application/pdf,text/csv" onChange={e=>{setFile(e.target.files?.[0]||null);setStatementMeta(null);setMessage("");setError("");}}/><small className="muted">PDF, CSV or Excel · maximum 20 MB. Statement dates and balances are read from the uploaded file.</small></label>
    </div>
    {statementMeta&&<div className="notice" style={{marginTop:12}}>Statement details detected: {statementMeta.periodStart} – {statementMeta.periodEnd} · Opening {money(statementMeta.openingBalance)} · Closing {money(statementMeta.closingBalance)}</div>}
    <div className="actions" style={{marginTop:12}}><button type="button" className="primary" disabled={busy||!canReconcile} onClick={upload}><FileUp size={16}/>{busy?"Processing…":"Upload & Read Statement"}</button>{file&&<span className="muted">{file.name} · {(file.size/1024/1024).toFixed(2)} MB</span>}</div>
    {error&&<div className="error" role="alert" style={{marginTop:12}}>{error}</div>}
    {message&&<div className="notice" style={{marginTop:12}}><CheckCircle2/> {message}</div>}
    <div style={{marginTop:18}}><h3>Uploaded statements</h3><div className="tablewrap"><table><thead><tr><th>Account</th><th>Period</th><th>File</th><th>Status</th><th>Uploaded</th><th></th></tr></thead><tbody>{statements.map(s=><tr key={s.id}><td>{banks.find(b=>b.id===s.bank_account_id)?.name||"Bank account"}</td><td>{s.period_start} – {s.period_end}</td><td>{s.original_file_name}</td><td>{s.status}</td><td>{s.created_at?new Date(s.created_at).toLocaleString():"—"}</td><td><button type="button" className="secondary" onClick={()=>openStatement(s)}>Review</button> <button type="button" className="secondary" onClick={()=>downloadStatement(s)}>Open file</button></td></tr>)}{!statements.length&&<tr><td colSpan="6">No bank statements uploaded yet.</td></tr>}</tbody></table></div></div>
    {active&&<div style={{marginTop:18}}>
      <div className="paneltitle"><div><h3>{active.original_file_name}</h3><p className="muted">{active.period_start} – {active.period_end} · {banks.find(b=>b.id===active.bank_account_id)?.name}</p></div><span className="pill">{active.status}</span></div>
      <div className="stats-grid" style={{marginBottom:14}}>
        <div className="stat"><span>Statement closing balance</span><strong>{money(active.closing_balance)}</strong></div>
        <div className="stat"><span>Book balance</span><strong>{money(bookBalance)}</strong></div>
        <div className="stat"><span>Outstanding book items</span><strong>{money(outstanding)}</strong></div>
        <div className="stat"><span>Adjusted difference</span><strong style={{color:Math.abs(difference)<.01?"#16803d":"#b42318"}}>{money(difference)}</strong></div>
      </div>
      <div className="notice"><AlertCircle/> The difference includes book transactions not yet shown on the statement, such as outstanding cheques and deposits in transit. Statement entries must all match before finalization. Unmatched book entries remain outstanding.</div>
      <div className="tablewrap"><table><thead><tr><th>Date</th><th>Bank statement description</th><th>Debit</th><th>Credit</th><th>Book transaction match</th></tr></thead><tbody>{lines.map(line=>{
        const available=candidates.filter(tx=>!matchedIds.has(tx.id)||tx.id===line.matched_bank_transaction_id);
        return <tr key={line.id}><td>{line.transaction_date}</td><td>{line.description}{line.reference&&<small className="muted">Ref: {line.reference}</small>}</td><td>{money(line.debit_amount)}</td><td>{money(line.credit_amount)}</td><td><select disabled={!canReconcile||active.status!=="DRAFT"||lineBusy===line.id} value={line.matched_bank_transaction_id||""} onChange={e=>setMatch(line.id,e.target.value)} style={{minWidth:280,maxWidth:"100%"}}><option value="">Unmatched — choose book entry</option>{available.map(tx=><option key={tx.id} value={tx.id}>{tx.transaction_date} · {tx.description||"Bank entry"} · {money(tx.amount)}</option>)}</select>{line.match_status==="MATCHED"&&<small style={{display:"block",color:"#16803d"}}>Matched</small>}</td></tr>
      })}{!lines.length&&<tr><td colSpan="5">No statement lines loaded.</td></tr>}</tbody></table></div>
      {active.status==="DRAFT"&&<div className="actions" style={{justifyContent:"space-between",marginTop:14}}><span className="muted">{matchedCount} of {lines.length} statement transactions matched · {unmatchedBook.length} outstanding book transactions</span><button type="button" className="primary" disabled={busy||!canReconcile||matchedCount!==lines.length} onClick={finalize}><CheckCircle2 size={16}/>{busy?"Finalizing…":"Finalize Reconciliation"}</button></div>}
      {active.status==="RECONCILED"&&<div className="notice"><CheckCircle2/> Reconciliation finalized. Matched book transactions are locked as reconciled.</div>}
    </div>}
  </section>;
}
