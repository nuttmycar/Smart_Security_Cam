let _io = null;

exports.init = (io) => { _io = io; };

exports.broadcastEvent = (event, payload) => {
  if (_io) _io.emit(event, payload);
};
