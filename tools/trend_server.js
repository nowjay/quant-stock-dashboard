// Optional local mode: keep unrevealed bars and company information off the client.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const Trend = require('../assets/trend/engine.js');
const cases = require('../assets/trend/cases.js');
const root = path.resolve(__dirname,'..');
const dir = path.join(root,'.cache','trend-v1');
const port = Number(process.argv[2] || 8778);
fs.mkdirSync(dir,{recursive:true});
const types = {js:'text/javascript',html:'text/html',css:'text/css',svg:'image/svg+xml'};
http.createServer(async (req,res)=>{
  function reply(code,type,data) {
    res.writeHead(code,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store'});
    res.end(data);
  }
  try {
    const url = req.url.split('?')[0];
    if (url === '/game' && req.method === 'POST' && req.headers['content-type'] === 'application/json') {
      let input = '';
      for await (const chunk of req) {
        input += chunk;
        if (input.length > 1024) throw Error('요청이 너무 큽니다.');
      }
      const {id,cmd} = JSON.parse(input);
      const key = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id) ? id : randomUUID();
      const file = path.join(dir,key+'.json');
      const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : Trend.session(cases);
      const result = Trend.update(cases,state,cmd);
      fs.writeFileSync(file+'.tmp',JSON.stringify(state));
      fs.renameSync(file+'.tmp',file);
      return reply(200,'application/json',JSON.stringify({id:key,...result}));
    }
    if (url==='/assets/trend/cases.js') return reply(200,types.js,'const trendCases = null;');
    if (url==='/assets/trend/indices.js') return reply(200,types.js,'const trendIndices = null;');
    const name = url==='/' ? '/trend.html' : url;
    if (/^\/(trend\.html|assets\/trend\/(app\.js|chart\.js|engine\.js|style\.css|summit\.svg))$/.test(name)) {
      return reply(200,types[name.split('.').pop()],fs.readFileSync(root+name));
    }
    reply(404,'text/plain','Not found');
  } catch (err) {
    reply(400,'application/json',JSON.stringify({error:err.code ? '저장 파일을 확인해 주세요.' : err.message}));
  }
}).listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+port+'/trend.html'));
