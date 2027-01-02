/**
 * Apps made in DevStudio run in a sandbox without an origin of their own, where the
 * browser refuses localStorage. This gives them a working replacement, so an app that
 * remembers things does not crash. A published app also keeps its data: the page around
 * it stores the values under the app's own key on the visitor's device.
 */
export const APP_STORAGE_MESSAGE = "experts:app-storage";
const LIMIT = 1_000_000;

const keyFor = (slug: string) => "expertsteam.app-data:" + slug;

export function readAppStorage(slug: string): Record<string, string> {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(keyFor(slug)) ?? "{}");
    return sanitizeAppStorage(value) ?? {};
  } catch {
    return {};
  }
}

export function writeAppStorage(slug: string, value: unknown): void {
  const data = sanitizeAppStorage(value);
  if (!data) return;
  try {
    if (Object.keys(data).length) window.localStorage.setItem(keyFor(slug), JSON.stringify(data));
    else window.localStorage.removeItem(keyFor(slug));
  } catch {
    /* Private browsing or a full device: the app still works until it is closed. */
  }
}

/** Only a small map of text values is accepted from an app. */
export function sanitizeAppStorage(value: unknown): Record<string, string> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const data: Record<string, string> = {};
  let size = 0;
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== "string") return null;
    size += key.length + item.length;
    if (size > LIMIT) return null;
    data[key] = item;
  }
  return data;
}

export function appStorageScript(initial: Record<string, string> = {}): string {
  const data = JSON.stringify(initial)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  return `<script data-experts-app-storage>(function(){
function make(initial,save){var d=Object.create(null);Object.keys(initial).forEach(function(k){d[k]=initial[k]});
var api={getItem:function(k){k=String(k);return k in d?d[k]:null},setItem:function(k,v){d[String(k)]=String(v);save(d)},removeItem:function(k){delete d[String(k)];save(d)},clear:function(){Object.keys(d).forEach(function(k){delete d[k]});save(d)},key:function(i){var k=Object.keys(d)[i];return k===undefined?null:k}};
return new Proxy(api,{get:function(t,k){if(k==="length")return Object.keys(d).length;if(k in t)return t[k];return typeof k==="string"&&k in d?d[k]:undefined},set:function(t,k,v){t.setItem(k,v);return true},deleteProperty:function(t,k){t.removeItem(k);return true},has:function(t,k){return k in t||k in d},ownKeys:function(){return Object.keys(d)},getOwnPropertyDescriptor:function(t,k){return k in d?{value:d[k],writable:true,enumerable:true,configurable:true}:undefined}})}
function blocked(n){try{window[n].getItem("x");return false}catch(e){return true}}
var timer=0;function send(d){clearTimeout(timer);timer=setTimeout(function(){parent.postMessage({type:"${APP_STORAGE_MESSAGE}",data:Object.assign({},d)},"*")},50)}
if(blocked("localStorage"))Object.defineProperty(window,"localStorage",{configurable:true,value:make(${data},send)});
if(blocked("sessionStorage"))Object.defineProperty(window,"sessionStorage",{configurable:true,value:make({},function(){})});
})();</script>`;
}
