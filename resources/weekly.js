define('weekly-timesheet/item', ['wrm/context-path'], function (contextPath) {
    function WeeklyTimesheet(API) {
        this.API = API;
    }

    WeeklyTimesheet.prototype.render = function (context, preferences = {}) {
        const API = this.API;
        const root = context.jquery ? context[0] : context;
        root.innerHTML = `<form><label>Логин Jira <input class="wt-login" required></label><button>Показать</button></form>
<nav><button class="wt-prev" aria-label="Предыдущая неделя">←</button><button class="wt-today">Текущая неделя</button><button class="wt-next" aria-label="Следующая неделя">→</button></nav>
<p class="wt-status" role="status"></p><table aria-label="Списания по дням"><tbody></tbody></table>`;
        const login = root.querySelector('.wt-login');
        const statusLine = root.querySelector('.wt-status');
        const rows = root.querySelector('tbody');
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
        function addRow(label, seconds) {
          const row = rows.insertRow();
          row.insertCell().textContent = label;
          row.insertCell().textContent = Math.floor(seconds/3600)+' ч '+Math.floor(seconds%3600/60)+' мин'+(seconds%60?' '+seconds%60+' с':'');
        }
        async function render() {
          const id = ++generation;
          rows.replaceChildren();
          statusLine.textContent = employee ? 'Загрузка…' : 'Введите логин сотрудника.';
          API.resize();
          if (!employee) return;
          const now = new Date();
          const monday = shifted(now, offset*7 - (now.getDay()+6)%7);
          const dates = Array.from({length:7}, (_,i)=>iso(shifted(monday,i)));
          const totals = Array(7).fill(0);
          try {
            const user = await api('user',{username:employee});
            const quoted = JSON.stringify(user.name);
            const jql = 'worklogAuthor = '+quoted+' AND worklogDate >= "'+iso(shifted(monday,-1))+'" AND worklogDate < "'+iso(shifted(monday,8))+'" ORDER BY key';
            await pages('search',{jql,fields:'key'},'issues',id,issue =>
              pages('issue/'+encodeURIComponent(issue.key)+'/worklog',{},'worklogs',id,log => {
                const day = dates.indexOf(log.started.slice(0,10));
                if (day >= 0 && log.author && log.author.key === user.key) totals[day] += log.timeSpentSeconds;
              }));
            if (id !== generation) return;
            statusLine.textContent = user.displayName+' · '+dates[0]+' — '+dates[6];
            dates.forEach((date,i)=>addRow(['Пн','Вт','Ср','Чт','Пт','Сб','Вс'][i]+' '+date,totals[i]));
            addRow('Итого',totals.reduce((a,b)=>a+b,0));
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
