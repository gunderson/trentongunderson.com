const express = require('express');
const path = require('path');
const sass = require('sass');
const app = express();
const port = process.env.PORT || 3004;

app.get('/css/style.css', (req, res) => {
  try {
    const result = sass.compile(path.join(__dirname, '../sass/style.scss'));
    res.set('Cache-Control', 'no-store');
    res.type('css').send(result.css);
  } catch (error) {
    console.error('Sass compile failed:', error);
    res.status(500).type('css').send('body{font-family:sans-serif}');
  }
});

app.use(express.static(__dirname + '/../../public'));
app.use('/images', express.static(__dirname + '/../images'));

app.set('view engine', 'pug');
app.set('views', __dirname + '/../pug');

app.use((req, res, next) => {
  res.locals.version = require('../../package.json').version;
  next();
});

app.get('/', (req, res) => {
  res.render('index');
});

app.post('/github-webhook', (req, res) => {
  const { body } = req;
  if (body && body.repository && body.repository.name === 'trentongunderson.com') {
    console.log('Received webhook for trentongunderson.com');
    const { exec } = require('child_process');
    exec('git pull', (error, stdout, stderr) => {
      if (error) {
        console.error('Error executing git pull:', error);
        return res.sendStatus(500);
      }
      console.log('Git pull successful');
      console.log(stdout);
      console.error(stderr);

      // Execute build script here
      exec('npm run build', (error, stdout, stderr) => {
        if (error) {
          console.error('Error executing build script:', error);
          return res.sendStatus(500);
        }
        console.log('Build script executed successfully');
        console.log(stdout);
        console.error(stderr);

        // Restart PM2 process here
        exec('pm2 restart trentongunderson.com', (error, stdout, stderr) => {
          if (error) {
            console.error('Error restarting PM2 process:', error);
            return res.sendStatus(500);
          }
          console.log('PM2 process restarted successfully');
          console.log(stdout);
          console.error(stderr);

          res.sendStatus(200);
        });
      });
    });
  } else {
    console.log('Invalid webhook payload');
    res.sendStatus(400);
  }
});

app.listen(port, () => {
  console.log('Server is running on port ' + port);
});
