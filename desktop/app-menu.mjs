// macOS takes Quit, Copy and Paste from the application menu. Without one,
// Cmd+Q does nothing and reopening the client only brings back the old window.
export function macMenuTemplate(name) {
  const separator = { type:'separator' };
  return [
    { label:name, submenu:[
      { role:'about', label:`关于 ${name}` }, separator,
      { role:'hide', label:`隐藏 ${name}` }, { role:'hideOthers', label:'隐藏其他' }, { role:'unhide', label:'全部显示' }, separator,
      { role:'quit', label:`退出 ${name}` },
    ] },
    { label:'编辑', submenu:[
      { role:'undo', label:'撤销' }, { role:'redo', label:'重做' }, separator,
      { role:'cut', label:'剪切' }, { role:'copy', label:'复制' }, { role:'paste', label:'粘贴' }, { role:'selectAll', label:'全选' },
    ] },
    { label:'窗口', submenu:[{ role:'minimize', label:'最小化' }, { role:'close', label:'关闭窗口' }] },
  ];
}
