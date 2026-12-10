const https = require('https');
const fs = require('fs');

async function download(url, dest) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (response) => {
      if (response.statusCode === 301 || response.statusCode === 302) {
        return download(response.headers.location, dest).then(resolve, reject);
      }
      if (response.statusCode !== 200) {
        return reject(new Error('Status ' + response.statusCode));
      }
      const file = fs.createWriteStream(dest);
      response.pipe(file);
      file.on('finish', () => {
        file.close(resolve);
      });
    }).on('error', (err) => {
      fs.unlink(dest, () => {});
      reject(err);
    });
  });
}

(async () => {
  try {
    console.log('Downloading rivers...');
    await download('https://naciscdn.org/naturalearth/10m/physical/ne_10m_rivers_lake_centerlines.zip', '/app/applet/rivers.zip');
    console.log('Downloading lakes...');
    await download('https://naciscdn.org/naturalearth/10m/physical/ne_10m_lakes.zip', '/app/applet/lakes.zip');
    console.log('Downloads complete.');
  } catch (err) {
    console.error(err);
  }
})();
