define('weekly-timesheet/item', ['wrm/context-path'], function (contextPath) {
    function WeeklyTimesheet(API) {
        this.API = API;
    }

    WeeklyTimesheet.prototype.render = function (context, preferences = {}) {
        const API = this.API;
        const root = context.jquery ? context[0] : context;
        root.innerHTML = `<form><label>Логин Jira <input class="wt-login" required></label><button>Показать</button></form>
<nav><button class="wt-prev" aria-label="Предыдущая неделя">←</button><button class="wt-today">Текущая неделя</button><button class="wt-next" aria-label="Следующая неделя">→</button></nav>
<p class="wt-status" role="status"></p><div class="wt-scroll"><table class="wt-report" aria-label="Списания по дням" hidden><thead></thead><tbody></tbody><tfoot></tfoot></table></div>`;
        const login = root.querySelector('.wt-login');
        const statusLine = root.querySelector('.wt-status');
        const table = root.querySelector('.wt-report');
        let offset = 0, generation = 0, employee = preferences.employee || '';
        login.value = employee;
        root.querySelector('form').hidden = !API.isEditable();
        function shifted(day, count) {
          const result = new Date(day);
          result.setDate(result.getDate() + count);
          return result;
        }
        function iso(day) {
          return [day.getFullYear(), String(day.getMonth()+1).padStart(2,'0'), String(day.getDate()).padStart(2,'0')].join('-');
        }
        async function api(path, params = {}) {
          const url = new URL(contextPath() + '/rest/api/2/' + path, window.location.origin);
          url.search = new URLSearchParams(params);
          const response = await fetch(url, {credentials:'same-origin', headers:{Accept:'application/json'}});
          if (!response.ok) throw Error('Jira вернула HTTP ' + response.status);
          return response.json();
        }
        async function pages(path, params, field, id, consume) {
          let index = 0;
          while (id === generation) {
            const page = await api(path, {...params, startAt:index, maxResults:100});
            if (id !== generation) return;
            if (page.startAt !== index || !Array.isArray(page[field])) throw Error('Не удалось прочитать страницу Jira');
            for (const item of page[field]) {
              if (id !== generation) return;
              await consume(item);
            }
            index += page[field].length;
            if (index >= page.total) return;
            if (!page[field].length) throw Error('Неполный ответ Jira');
          }
        }
        function duration(seconds) {
          const hours = Math.floor(seconds / 3600);
          const minutes = Math.floor(seconds % 3600 / 60);
          const remainder = seconds % 60;
          return [hours && hours + ' ч', minutes && minutes + ' мин', remainder && remainder + ' с']
            .filter(Boolean).join(' ') || '0 ч';
        }
        function heading(row, text, scope) {
          const cell = document.createElement('th');
          cell.scope = scope;
          cell.textContent = text;
          row.append(cell);
          return cell;
        }
        function showWeek(name, dates, days) {
          const header = table.tHead.insertRow();
          const person = table.tBodies[0].insertRow();
          const footer = table.tFoot.insertRow();
          heading(header, 'ФИО сотрудника', 'col');
          heading(person, name, 'row');
          heading(footer, 'Итого', 'row');
          const labels = ['Пн','Вт','Ср','Чт','Пт','Сб','Вс'];
          let weekSeconds = 0;
          days.forEach((issues, i) => {
            if (i >= 5 && !issues.size) return;
            const [, month, day] = dates[i].split('-');
            const title = heading(header, labels[i], 'col');
            const date = document.createElement('small');
            date.textContent = day + '.' + month;
            title.append(date);
            const cell = person.insertCell();
            let daySeconds = 0;
            for (const [key, issue] of issues) {
              const line = document.createElement('div');
              const link = document.createElement('a');
              link.href = contextPath() + '/browse/' + encodeURIComponent(key);
              link.textContent = key;
              link.title = issue.summary;
              line.append(link, ' · ' + duration(issue.seconds));
              cell.append(line);
              daySeconds += issue.seconds;
            }
            if (!issues.size) cell.textContent = '—';
            footer.insertCell().textContent = duration(daySeconds);
            weekSeconds += daySeconds;
          });
          heading(header, 'Итого', 'col');
          person.insertCell().textContent = duration(weekSeconds);
          footer.insertCell().textContent = duration(weekSeconds);
          table.hidden = false;
        }
        async function render() {
          const id = ++generation;
          table.hidden = true;
          for (const section of [table.tHead, table.tBodies[0], table.tFoot]) section.replaceChildren();
          statusLine.textContent = employee ? 'Загрузка…' : 'Введите логин сотрудника.';
          API.resize();
          if (!employee) return;
          const now = new Date();
          const monday = shifted(now, offset*7 - (now.getDay()+6)%7);
          const dates = Array.from({length:7}, (_,i)=>iso(shifted(monday,i)));
          const days = dates.map(() => new Map());
          try {
            const user = await api('user',{username:employee});
            const quoted = JSON.stringify(user.name);
            const jql = 'worklogAuthor = '+quoted+' AND worklogDate >= "'+iso(shifted(monday,-1))+'" AND worklogDate < "'+iso(shifted(monday,8))+'" ORDER BY key';
            await pages('search',{jql,fields:'summary'},'issues',id,issue =>
              pages('issue/'+encodeURIComponent(issue.key)+'/worklog',{},'worklogs',id,log => {
                const day = dates.indexOf(log.started.slice(0,10));
                if (day < 0 || !log.author || log.author.key !== user.key) return;
                const entries = days[day];
                if (!entries.has(issue.key)) entries.set(issue.key, {summary: issue.fields.summary, seconds: 0});
                entries.get(issue.key).seconds += log.timeSpentSeconds;
              }));
            if (id !== generation) return;
            statusLine.textContent = dates[0]+' — '+dates[6];
            showWeek(user.displayName, dates, days);
          } catch (error) {
            if (id === generation) statusLine.textContent = 'Не удалось получить списания. '+error.message;
          }
          API.resize();
        }
        root.querySelector('form').onsubmit = event => {
          event.preventDefault();
          employee = login.value.trim();
          if (API.isEditable()) API.savePreferences({employee, isConfigured: true});
          render();
        };
        root.querySelector('.wt-prev').onclick = ()=>{offset--;render()};
        root.querySelector('.wt-next').onclick = ()=>{offset++;render()};
        root.querySelector('.wt-today').onclick = ()=>{offset=0;render()};
        render();
    };

    WeeklyTimesheet.prototype.renderEdit = WeeklyTimesheet.prototype.render;
    return WeeklyTimesheet;
});
