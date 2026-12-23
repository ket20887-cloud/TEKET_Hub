// ลิงก์รูปโปรไฟล์: อ่านรายการ "รหัสนักเรียน ลิงก์" ทีละบรรทัด และแปลงลิงก์ Google Drive ให้แสดงเป็นรูปได้
const Photo = (() => {
  // ลิงก์แชร์ของ Drive (file/d/ID, open?id=ID, uc?id=ID) -> ลิงก์ภาพย่อที่ฝังในหน้าเว็บได้ (ไฟล์ต้องแชร์เป็น "ทุกคนที่มีลิงก์")
  const drive = u => {
    const m = u.match(/drive\.google\.com\/(?:file\/d\/|open\?(?:[^#\s]*&)?id=|uc\?(?:[^#\s]*&)?id=)([\w-]{10,})/);
    return m ? `https://drive.google.com/thumbnail?id=${m[1]}&sz=w400` : u;
  };
  // แต่ละบรรทัด: มีรหัส 5 หลัก + ลิงก์ https  หรือ  รหัส + คำว่า ลบ (เอารูปออก)
  function parse(text) {
    const rows = new Map(), bad = [];
    String(text).split(/\r?\n/).map(l => l.trim()).filter(Boolean).forEach((line, i) => {
      const link = line.match(/https?:\/\/\S+/);
      const head = link ? line.replace(link[0], ' ') : line;
      const sid = (head.match(/(?:^|\D)(\d{5})(?!\d)/) || [])[1];
      if (!sid) return bad.push(`บรรทัด ${i + 1}: ไม่พบรหัสนักเรียน 5 หลัก`);
      if (!link) {
        if (/ลบ/.test(head)) return rows.set(sid, '');
        return bad.push(`บรรทัด ${i + 1} (${sid}): ไม่มีลิงก์ (ถ้าจะเอารูปออกให้เขียนว่า ลบ)`);
      }
      if (!/^https:\/\//i.test(link[0])) return bad.push(`บรรทัด ${i + 1} (${sid}): ลิงก์ต้องขึ้นต้นด้วย https://`);
      rows.set(sid, drive(link[0].replace(/[),.;]+$/, '')));
    });
    return { rows: [...rows].map(([sid, url]) => ({ sid, url })), bad };
  }
  return { parse, drive };
})();
