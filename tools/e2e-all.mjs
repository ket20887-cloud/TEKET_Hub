// เปิดเซิร์ฟเวอร์ทดลองใหม่ให้ชุดทดสอบเบราว์เซอร์แต่ละชุด แล้วปิดตัวที่เปิดเอง
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
let failed = 0;
for (const [script, port] of [['e2e.mjs', 5200], ['e2e-video.mjs', 5201], ['e2e-live.mjs', 5202]]) {
  const server = spawn(process.execPath, ['tools/dev-server.mjs'], { cwd: root, env: { ...process.env, PORT: port, DEMO: '0' } });
  try {
    await new Promise((resolve, reject) => {
      server.stdout.on('data', d => String(d).includes('http://') && resolve());
      let err = '';
      server.stderr.on('data', d => err += d);
      server.on('exit', () => reject(new Error('เซิร์ฟเวอร์ไม่ขึ้น: ' + err.slice(0, 600))));
    });
    console.log('=== ' + script);
    const code = await new Promise(resolve => spawn(process.execPath, ['tools/' + script], { cwd: root, stdio: 'inherit', env: { ...process.env, BASE: `http://127.0.0.1:${port}/` } }).on('exit', resolve));
    if (code) failed++;
  } finally {
    server.kill();
  }
}
console.log(failed ? `ไม่ผ่าน ${failed} ชุด` : 'ชุดทดสอบเบราว์เซอร์ผ่านทั้ง 3 ชุด');
process.exit(failed ? 1 : 0);
