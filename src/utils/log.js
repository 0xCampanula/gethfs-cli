const color = require('colors-cli/safe');
const errorColor = color.red.bold;
const warningColor = color.yellow.bold;
const infoColor = color.blue.bold;
const successColor = color.green.bold;

class Logger {

    static error(message) {
        // Any reported error means the command did not fully succeed; surface it
        // to the shell so CI and scripts do not treat the run as successful.
        process.exitCode = 1;
        console.error(errorColor(`❌  错误：      ${message}`));
    }

    static warning(message) {
        console.warn(warningColor(`⚠️ 警告：      ${message}`));
    }

    static info(message) {
        console.info(infoColor(`ℹ️ 提示：      ${message}`));
    }

    static success(message) {
        console.log(successColor(`✅  完成：      ${message}`));
    }

    static log(message) {
        console.log(message);
    }

    static multi(segments) {
        const mapped = segments.map(seg => {
            switch (seg.color) {
                case 'error': return errorColor(seg.text);
                case 'warning': return warningColor(seg.text);
                case 'info': return infoColor(seg.text);
                case 'success': return successColor(seg.text);
                default: return seg.text;
            }
        });
        console.log(mapped.join(''));
    }
}

module.exports = {
    Logger
}

