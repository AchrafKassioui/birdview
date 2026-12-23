////////////////////////////////////////////////////////////////////////
//
// Birdview.js
// 3.0
// Updated: 23 Dec 2026
// Published: 20 May 2017
//
// www.achrafkassioui.com/birdview/
//
// Copyright (C) 2017-2027 Achraf Kassioui
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or any
// later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// https://www.gnu.org/licenses/gpl-3.0.en.html
//
////////////////////////////////////////////////////////////////////////

(function(root, factory){
    if(typeof define === 'function' && define.amd){
        define([], function(){
            return factory(root);
        });
    }else if(typeof exports === 'object'){
        module.exports = factory(root);
    }else{
        root.birdview = factory(root);
    }
})(typeof global !== 'undefined' ? global : typeof window !== 'undefined' ? window : this, function(window){
    'use strict';

    ////////////////////////////////////////////////////////////////////////
    //
    // State
    //
    ////////////////////////////////////////////////////////////////////////

    var birdview = {};
    var settings;

    var html = document.documentElement;
    var body = document.body;
    var overlay;
    var top_button;
    var button;
    var page_watcher;
    var titles;

    // state machine: page, opening, map, closing. Changed by go()
    var state = 'page';
    var paused = false;
    var watcher = null;

    var page = { top: 0, left: 0, width: '', offsetWidth: 0, height: 0, below: 0, offset: 0, windowWidth: 0 };

    var fades = [];

    var turned_on_at = 0;

    // Initial scroll positions of the page and the map
    var origin = { page: 0, map: 0 };

    var spring = {
        now: { scale: 1, x: 0, y: 0 },
        speed: { scale: 0, x: 0, y: 0 },
        target: { scale: 1, x: 0, y: 0 },
        animations: [],
        frame: 0
    };

    var map = null;

    var touch = {
        startX: 0,
        startY: 0,
        startSpan: 0,
        pinch: null,
        zoomed: false,
        count: 0,
        began: 0,
        moved: false
    };

    // Call to finish the current drag
    var drag = null;

    // Give Safari a frame to draw the initial scale on long pages
    var wait_first_frame = true;

    var supports = 'ResizeObserver' in window && 'closest' in Element.prototype;

    ////////////////////////////////////////////////////////////////////////
    //
    // Default settings
    //
    ////////////////////////////////////////////////////////////////////////

    // Private settings
    var origin_X = 50;           // horizontal alignment of the map (0 left, 50 center, 100 right)
    var jump_speed = 8000;       // target scroll speed for the jump buttons, in px/s
    var min_fit = 0.85;          // minimum fraction of the requested zoom allowed to fit the page
    
    var defaults = {
        shortcut: 90,             // keyboard shortcut (90 for Z)
        button: true,             // show the built-in button
        button_text: 'Birdview',  // button label
        top_button: true,         // show a button to the top of the page beside the built-in button
        adaptive_button: true,    // use a light button on dark backgrounds
        overlay: true,            // show the overlay and its controls
        overlay_transition: 0.3,  // fade duration in seconds
        margin: 8,                // overlay margin in pixels
        stiffness: 300,           // higher values speed up the spring, 0 skips the animation
        zoom: 0.20,               // map scale for long pages (0.20 for 20%)
        titles: true,             // show section titles from data-birdview-title
        jump_buttons: false,      // show buttons to jump to the top and bottom
        fade_fixed: true,         // fade out fixed elements while viewing the map
        callback_start: null,     // called when the page starts to zoom out
        callback_end: null,       // called when the page returns to full size
        touch: true               // enable pinch and tap gestures
    };

    ////////////////////////////////////////////////////////////////////////
    //
    // Buttons
    //
    ////////////////////////////////////////////////////////////////////////

    function createButtons(){
        button = document.createElement('button');
        button.type = 'button';
        button.innerText = settings.button_text;
        button.id = 'birdview_auto_generated_button';
        button.classList.add('birdview_toggle');
        html.appendChild(button);
        if(settings.top_button){
            top_button = document.createElement('button');
            top_button.type = 'button';
            top_button.id = 'birdview_auto_generated_top_button';
            top_button.title = 'Top of the page';
            top_button.setAttribute('aria-label', top_button.title);
            html.appendChild(top_button);
        }
        updateButtons();

        window.addEventListener('scroll', updateButtons, {passive: true});
        window.addEventListener('resize', updateButtons);
        page_watcher = new ResizeObserver(updateButtons);
        page_watcher.observe(body);
        page_watcher.observe(button, {box: 'border-box'});
        if(settings.adaptive_button) followBackdrop();
    }

    function updateButtons(){
        if(!button || state !== 'page') return;
        button.classList.toggle('birdview_page_fits', pageFits());
        if(!top_button) return;
        top_button.classList.toggle('birdview_at_top', window.scrollY <= 0);
        // Beside the Birdview button, whatever its text
        top_button.style.right = html.clientWidth - button.getBoundingClientRect().left + 8 + 'px';
    }

    function removeButtons(){
        if(!button) return;
        window.removeEventListener('scroll', updateButtons, {passive: true});
        window.removeEventListener('resize', updateButtons);
        page_watcher.disconnect();
        button.remove();
        if(top_button) top_button.remove();
        button = null;
        top_button = null;
    }

    function scrollToTop(){
        var reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
        window.scrollTo({ top: 0, behavior: reduced ? 'instant' : 'smooth' });
    }

    // Adaptive button
    var backdropWatcher = null;
    var backdropFrame = 0;

    function isDark(color){
        var parts = color.match(/[\d.]+/g);
        if(!parts || parts.length < 3) return null;
        if(parts.length > 3 && Number(parts[3]) < 0.5) return null;
        var luminance = (0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2]) / 255;
        return luminance < 0.4;
    }

    // Sample the background under the center of the button
    function updateBackdrop(){
        backdropFrame = 0;
        if(!button || zoomedOut()) return;
        var box = button.getBoundingClientRect();
        var stack = document.elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        var dark = false;
        for(var i = 0; i < stack.length; i++){
            if(stack[i] === button || (overlay && overlay.contains(stack[i]))) continue;
            var found = isDark(getComputedStyle(stack[i]).backgroundColor);
            if(found !== null){
                dark = found;
                break;
            }
        }
        button.classList.toggle('birdview_on_dark', dark);
        if(top_button) top_button.classList.toggle('birdview_on_dark', dark);
    }

    function checkBackdrop(){
        if(!backdropFrame) backdropFrame = requestAnimationFrame(updateBackdrop);
    }

    function followBackdrop(){
        backdropWatcher = new MutationObserver(checkBackdrop);
        backdropWatcher.observe(html, {attributes: true, attributeFilter: ['class', 'style']});
        backdropWatcher.observe(body, {attributes: true, attributeFilter: ['class', 'style']});
        window.addEventListener('scroll', checkBackdrop, {passive: true});
        window.addEventListener('resize', checkBackdrop);
        window.addEventListener('load', checkBackdrop);
        document.addEventListener('transitionend', checkBackdrop);
        checkBackdrop();
    }

    function unfollowBackdrop(){
        if(backdropWatcher) backdropWatcher.disconnect();
        backdropWatcher = null;
        cancelAnimationFrame(backdropFrame);
        backdropFrame = 0;
        window.removeEventListener('scroll', checkBackdrop, {passive: true});
        window.removeEventListener('resize', checkBackdrop);
        window.removeEventListener('load', checkBackdrop);
        document.removeEventListener('transitionend', checkBackdrop);
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Overlay
    //
    ////////////////////////////////////////////////////////////////////////

    function showOverlay(){
        if(!settings.overlay) return;
        if(!overlay){
            overlay = document.createElement('div');
            overlay.id = 'birdview_auto_generated_overlay';
            overlay.style.setProperty('--birdview-fade', settings.overlay_transition + 's');
            overlay.style.setProperty('--birdview-margin', settings.margin + 'px');
            html.appendChild(overlay);
            overlay.offsetHeight;
        }
        overlay.classList.toggle('birdview_on_dark', darkPage());
        overlay.classList.remove('fading');
        overlay.classList.add('show', 'held');
        overlay.classList.remove('frame_ready');
        overlay.replaceChildren();

        var header = document.createElement('div');
        header.className = 'birdview_header';

        if(location.pathname != '/'){
            var crumbs = document.createElement('div');
            crumbs.className = 'birdview_crumbs';
            var home = document.createElement('a');
            home.href = '/';
            home.innerText = 'Home';
            crumbs.appendChild(home);
            var here = document.createElement('div');
            here.className = 'birdview_here';
            here.appendChild(document.createTextNode('/'));
            var title = document.createElement('a');
            title.href = window.location.href;
            title.innerText = document.title;
            here.appendChild(title);
            crumbs.appendChild(here);
            header.appendChild(crumbs);
        }

        var close = document.createElement('button');
        close.type = 'button';
        close.innerText = 'X';
        close.title = 'Close Birdview';
        close.classList.add('birdview_toggle');
        header.appendChild(close);
        overlay.appendChild(header);

        // Show keyboard/pinch shortcut until the visitor uses them
        var hint = '';
        if(learned()){
        }else if(matchMedia('(any-hover: hover) and (any-pointer: fine)').matches){
            hint = String.fromCharCode(settings.shortcut) + ' to toggle';
        }else if(settings.touch && matchMedia('(any-pointer: coarse)').matches){
            hint = 'Pinch to toggle';
        }
        if(hint){
            var help = document.createElement('span');
            help.innerText = hint;
            overlay.appendChild(help);
        }

        showEdges();
    }
    
    function learned(){
        try{ return localStorage.getItem('birdview_learned') === '1'; }catch(error){ return false; }
    }

    function learn(){
        try{ localStorage.setItem('birdview_learned', '1'); }catch(error){}
    }

    // The frame fades out with the overlay
    function fadeOverlay(){
        if(!overlay) return;
        clearTimeout(frame_timer);
        var children = Array.prototype.slice.call(overlay.children);
        for(var i = 0; i < children.length; i++){
            if(!children[i].classList.contains('birdview_frame')) children[i].remove();
        }
        overlay.classList.remove('frame_ready');
        overlay.classList.add('fading');
    }

    function hideOverlay(){
        if(overlay) overlay.remove();
        overlay = null;
    }

    function darkPage(){
        var colors = [getComputedStyle(html).backgroundColor, getComputedStyle(body).backgroundColor];
        for(var i = 0; i < colors.length; i++){
            var dark = isDark(colors[i]);
            if(dark !== null) return dark;
        }
        return false;
    }

    function removeInterface(){
        unfollowBackdrop();
        removeButtons();
        if(overlay) overlay.remove();
        removeTitles();
        overlay = null;
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Top and end buttons
    //
    ////////////////////////////////////////////////////////////////////////

    function showEdges(){
        if(settings.jump_buttons){
            ['top', 'end'].forEach(function(where){
                var jump = document.createElement('button');
                jump.type = 'button';
                jump.className = 'birdview_jump birdview_jump_' + where;
                jump.setAttribute('data-birdview-edge', where);
                jump.title = where === 'top' ? 'Top of the page' : 'End of the page';
                overlay.appendChild(jump);
            });
        }
        var frame = document.createElement('button');
        frame.type = 'button';
        frame.className = 'birdview_frame';
        frame.title = 'Drag to move, click to land';
        frame.addEventListener('pointerdown', grabFrame, false);
        overlay.appendChild(frame);
        placeEdges();
    }

    function placeEdges(){
        if(!overlay || !map) return;
        var width = page.offsetWidth * map.scale;
        var right = (html.clientWidth - width) * origin_X / 100 + width - settings.margin;
        overlay.style.setProperty('--birdview-map-right', right + 'px');
        overlay.style.setProperty('--birdview-map-left', (right - width) + 'px');
        overlay.classList.toggle('birdview_fits', map.fits);
        placeFrame();
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Frame
    //
    ////////////////////////////////////////////////////////////////////////

    function frameShown(){
        return !!(map && !map.fits);
    }

    // Viewport height with the browser toolbars visible
    var frame_visible = 0;
    var map_still = false;
    var scroll_timeline = !!(window.CSS && CSS.supports && CSS.supports('animation-timeline: scroll()'));

    function smallestWindowHeight(){
        var probe = document.createElement('div');
        probe.style.cssText = 'position: fixed; top: 0; height: 100vh; height: 100svh; visibility: hidden; pointer-events: none';
        html.appendChild(probe);
        var height = Math.min(probe.offsetHeight, windowSize().height);
        probe.remove();
        return height;
    }

    function frameGeometry(){
        var visible = frame_visible || windowSize().height;
        var height = visible * map.scale;
        var range = Math.max(1, Math.ceil(mapHeight()) - window.innerHeight);
        return {
            height: height,
            range: range,
            travel: Math.max(1, (overlay ? overlay.clientHeight : visible - edge() * 2) - height),
            progress: Math.min(1, Math.max(0, window.scrollY / range))
        };
    }

    // The page, map and frame share a scroll position expressed as a fraction from 0 to 1
    function pageScrollAt(progress){
        return progress * Math.max(0, pageHeight() - windowSize().height);
    }

    function progressAt(page_scroll){
        var range = pageHeight() - windowSize().height;
        return range > 0 ? Math.min(1, Math.max(0, page_scroll / range)) : 0;
    }

    function placeFrame(progress, geometry){
        if(!overlay || !zoomedOut() || !map) return;
        geometry = geometry || frameGeometry();
        var frame = overlay.querySelector('.birdview_frame');
        if(!frame) return;
        // The CSS scroll animation moves the frame, except while zooming or dragging
        var placed = typeof progress === 'number' || !scroll_timeline || !map_still;
        if(placed) frame.style.setProperty('transform', 'translateY(' + ((typeof progress === 'number' ? progress : geometry.progress) * geometry.travel) + 'px)', 'important');
        else frame.style.removeProperty('transform');
        var height = geometry.height + 'px';
        if(overlay.style.getPropertyValue('--birdview-frame-height') !== height) overlay.style.setProperty('--birdview-frame-height', height);
    }

    var frame_timer = 0;

    function showFrameLater(duration){
        clearTimeout(frame_timer);
        if(!zoomedOut()) return;
        frame_timer = setTimeout(function(){
            if(zoomedOut() && overlay) overlay.classList.add('frame_ready');
        }, duration * 0.4);
    }

    // Wait for the scroll timeline to match the frame before handing control back to CSS
    function handToScroll(tries){
        tries = tries || 0;
        var frame = overlay && overlay.querySelector('.birdview_frame');
        var drawn = frame && scroll_timeline && frame.getAnimations ? frame.getAnimations()[0] : null;
        var agreed = !drawn || !drawn.effect || Math.abs((drawn.effect.getComputedTiming().progress || 0) - frameGeometry().progress) < 0.0005;
        if(agreed || tries > 10){
            map_still = true;
            placeFrame();
            return;
        }
        requestAnimationFrame(function(){
            if(zoomedOut()) handToScroll(tries + 1);
        });
    }

    // Frame drag
    function grabFrame(e){
        if(e.button !== 0 || !zoomedOut()) return;
        e.preventDefault();
        var frame = e.currentTarget;
        // Measure once for the entire drag
        var geometry = frameGeometry();
        var drawn = scroll_timeline && frame.getAnimations ? frame.getAnimations()[0] : null;
        // Start the drag where the frame appears on screen
        if(drawn && drawn.effect && map_still) geometry.progress = drawn.effect.getComputedTiming().progress || 0;
        var start_Y = e.clientY;
        var start_scroll = window.scrollY;
        var offset = 0;
        var moved = false;
        frame.setPointerCapture(e.pointerId);
        frame.classList.add('dragging');
        placeFrame(geometry.progress, geometry);
        body.style.willChange = 'transform';
        // Use the latest pointer position at each refresh
        var pointer_Y = start_Y;
        var drag_frame = 0;
        function move(event){
            if(Math.abs(event.clientY - start_Y) > 3) moved = true;
            pointer_Y = event.clientY;
            if(!drag_frame) drag_frame = requestAnimationFrame(follow);
        }
        function follow(){
            drag_frame = 0;
            var progress = Math.min(1, Math.max(0, geometry.progress + (pointer_Y - start_Y) / geometry.travel));
            offset = progress * geometry.range - start_scroll;
            body.style.transform = transformOf({ scale: spring.now.scale, x: spring.now.x, y: spring.now.y - offset });
            if(titles) titles.style.transform = 'translateY(' + (-offset) + 'px)';
            placeFrame(progress, geometry);
        }
        function finish(){
            if(drag_frame){
                cancelAnimationFrame(drag_frame);
                follow();
            }
            drag = null;
            frame.classList.remove('dragging');
            frame.removeEventListener('pointermove', move, false);
            frame.removeEventListener('pointerup', release, false);
            frame.removeEventListener('pointercancel', release, false);
            body.style.willChange = '';
            if(offset){
                window.scrollTo(window.scrollX, start_scroll + offset);
                render();
                if(titles) titles.style.transform = '';
            }
            placeFrame();
        }
        function release(event){
            finish();
            if(moved || event.type !== 'pointerup') return;
            exitBirdview();
        }
        drag = finish;
        frame.addEventListener('pointermove', move, false);
        frame.addEventListener('pointerup', release, false);
        frame.addEventListener('pointercancel', release, false);
    }

    function endDrag(){
        if(drag) drag();
    }

    var jump_frame = 0;

    function jumpTo(where){
        if(!frameShown()) return exitBirdview(undefined, where === 'top' ? 0 : Infinity);
        cancelAnimationFrame(jump_frame);
        var from = window.scrollY;
        var to = where === 'top' ? 0 : Math.max(0, mapHeight() - windowSize().height);
        var distance = Math.abs(to - from);
        var duration = Math.min(3000, Math.max(300, distance / jump_speed * 1000));
        var started = null;
        function step(time){
            if(!zoomedOut()) return;
            if(started === null) started = time;
            var progress = distance < 1 ? 1 : Math.min(1, (time - started) / duration);
            var eased = progress < 0.5 ? 2 * progress * progress : 1 - Math.pow(-2 * progress + 2, 2) / 2;
            window.scrollTo(window.scrollX, from + (to - from) * eased);
            if(progress < 1) jump_frame = requestAnimationFrame(step);
            else exitBirdview(undefined, where === 'top' ? 0 : Infinity);
        }
        jump_frame = requestAnimationFrame(step);
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Section titles
    //
    ////////////////////////////////////////////////////////////////////////

    var labels = new Map();
    var titlesFrame = 0;

    function showTitles(){
        titlesFrame = 0;
        if(state === 'map') flyTitles([]);
    }

    // Titles follow their sections but stay the same size during the zoom
    function flyTitles(path){
        var flights = [];
        if(!settings.titles || state === 'page') return flights;
        if(!titles){
            titles = document.createElement('div');
            titles.id = 'birdview_auto_generated_titles';
            titles.setAttribute('aria-hidden', 'true');
            html.appendChild(titles);
        }
        var previous = labels;
        labels = new Map();
        titles.classList.toggle('birdview_on_dark', darkPage());
        var gap = settings.margin + 12;
        var width = page.left + map.x - 8 - gap;
        if(width < 24){
            titles.replaceChildren();
            return flights;
        }
        var now = spring.now;
        var end = path.length ? spring.target : now;
        var frame = body.getBoundingClientRect();
        var left = frame.left + window.scrollX + end.x - now.x - 8 - width;
        var top = frame.top + window.scrollY + end.y - now.y;
        var first = path[0];
        var last = path[path.length - 1];
        var view_top = window.scrollY - 100;
        var view_bottom = window.scrollY + windowSize().height + 100;
        // Measure every section and moving title before changing any of them
        var sections = [];
        body.querySelectorAll('[data-birdview-title]').forEach(function(element){
            var text = element.getAttribute('data-birdview-title');
            if(!text || !element.getClientRects().length) return;
            var down = (element.getBoundingClientRect().top - frame.top) / now.scale;
            if(path.length > 1){
                var from = top + first.y - end.y + first.scale * down;
                var to = top + last.y - end.y + last.scale * down;
                if(Math.max(from, to) < view_top || Math.min(from, to) > view_bottom) return;
            }
            var title = previous.get(element);
            sections.push({ element: element, text: text, down: down, title: title, seen: title && !path.length ? title.getBoundingClientRect().top + window.scrollY : 0 });
        });
        var fragment = document.createDocumentFragment();
        var reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
        sections.forEach(function(section){
            var title = section.title;
            var destination = top + end.scale * section.down;
            if(!title){
                title = document.createElement('div');
                title.className = 'birdview_title';
                fragment.appendChild(title);
            }else{
                previous.delete(section.element);
                var shift = section.seen - destination;
                if(!path.length && Math.abs(shift) > 1 && !reduced) slide(title, shift);
            }
            labels.set(section.element, title);
            if(title.textContent !== section.text) title.textContent = section.text;
            title.style.top = destination + 'px';
            title.style.left = left + 'px';
            title.style.width = width + 'px';
            if(path.length < 2) return;
            var keyframes = path.map(function(point){
                return { transform: 'translate(' + (point.x - end.x) + 'px, ' + (point.y - end.y + (point.scale - end.scale) * section.down) + 'px)' };
            });
            flights.push(title.animate(keyframes, { duration: (path.length - 1) / 60 * 1000, easing: 'linear' }));
        });
        previous.forEach(function(title){ title.remove(); });
        titles.appendChild(fragment);
        titles.style.height = html.style.height;
        return flights;
    }

    // Move a title from where it is on screen to its new place
    function slide(title, shift){
        var correction = title.animate([
            { transform: 'translateY(' + shift + 'px)' },
            { transform: 'translateY(0px)' }
        ], { duration: 240, easing: 'ease-in-out' });
        // Give the browser a frame to paint the starting position after layout.
        correction.pause();
        requestAnimationFrame(function(){
            if(state === 'map') correction.play();
            else correction.cancel();
        });
    }

    function scheduleTitles(){
        if(!titlesFrame) titlesFrame = requestAnimationFrame(showTitles);
    }

    function removeTitles(){
        cancelAnimationFrame(titlesFrame);
        titlesFrame = 0;
        labels.clear();
        if(titles) titles.remove();
        titles = null;
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Measurements
    //
    ////////////////////////////////////////////////////////////////////////

    function windowSize(){
        var visual = window.visualViewport;
        return visual ? { width: visual.width, height: visual.height } : { width: html.clientWidth, height: html.clientHeight };
    }

    function measurePage(){
        page.left = body.getBoundingClientRect().left + window.scrollX;
        page.width = getComputedStyle(body).width;
        page.offsetWidth = body.offsetWidth;
        page.windowWidth = html.clientWidth;
        page.height = html.scrollHeight;
    }

    function firstBlock(){
        return Array.prototype.find.call(body.children, function(child){
            return child.offsetHeight && !/absolute|fixed/.test(getComputedStyle(child).position);
        });
    }

    // In the map layout, the body contains the margins at both ends of the page
    function measureEnds(){
        var first = firstBlock();
        var before = first ? first.getBoundingClientRect().top : 0;
        page.offset = 0;
        setLayout('map', page.height);
        // Keep the content in place when the body's margin and the content's no longer merge
        page.offset = first ? before - first.getBoundingClientRect().top : 0;
        body.style.top = page.offset + 'px';
        page.top = body.getBoundingClientRect().top + window.scrollY;
        page.below = page.height - page.top - body.offsetHeight;
    }

    function pageHeight(){
        return page.top + body.offsetHeight + page.below;
    }

    function edge(){
        return settings.overlay ? settings.margin : 0;
    }

    function fitScale(){
        return ((frame_visible || smallestWindowHeight()) - edge() * 2) / pageHeight();
    }

    // If the page almost fits, zoom out a little further to avoid a short scroll
    function mapScale(){
        var fit = fitScale();
        return Math.min(1, fit >= settings.zoom * min_fit ? fit : settings.zoom);
    }

    function mapZoom(){
        var scale = mapScale();
        return {
            scale: scale,
            fits: scale <= fitScale() + 0.0001,
            x: (html.clientWidth - page.offsetWidth * scale) * origin_X / 100 - page.left,
            y: page.top * scale - page.top + Math.max(edge(), (windowSize().height - pageHeight() * scale) / 2)
        };
    }

    function mapHeight(){
        return Math.max(pageHeight() * map.scale + edge() * 2, windowSize().height);
    }

    function clampScroll(scroll_Y, document_height){
        return Math.round(Math.min(Math.max(scroll_Y, 0), Math.max(0, document_height - windowSize().height)));
    }

    // Convert a screen position to a point in the unscaled body
    function bodyPointAt(screen_Y){
        var top = page.top + spring.now.y - window.scrollY;
        return (screen_Y - top) / spring.now.scale;
    }

    function atNativeScale(){
        return !window.visualViewport || Math.abs(window.visualViewport.scale - 1) < 0.01;
    }

    function distanceBetween(a, b){
        var dx = a.x - b.x;
        var dy = a.y - b.y;
        return Math.sqrt(dx * dx + dy * dy);
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Document height and scroll range
    //
    ////////////////////////////////////////////////////////////////////////

    function setLayout(next, document_height){
        var on = next === 'map';
        body.style.position = on ? 'absolute' : '';
        body.style.top = on ? page.offset + 'px' : '';
        body.style.left = on ? '0' : '';
        body.style.width = on ? page.width : '';
        html.style.height = on ? Math.ceil(document_height) + 'px' : '';
        // Keep the browser from adjusting the scroll position as the layout changes
        html.style.overflowAnchor = on ? 'none' : '';
        return Math.ceil(document_height);
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Fixed elements
    //
    ////////////////////////////////////////////////////////////////////////

    // A transform on the <body> breaks position: fixed
    // See: https://www.achrafkassioui.com/blog/position-fixed-and-css-transforms/
    function fadeFixedElements(out){
        if(!settings.fade_fixed) return;
        if(!out){
            fades.forEach(function(fade){
                if(fade.playbackRate > 0) fade.reverse();
            });
            return;
        }
        var faded = [];
        var elements = Array.prototype.slice.call(body.querySelectorAll('*'));
        if(button) elements.push(button);
        if(top_button) elements.push(top_button);
        elements.forEach(function(element){
            var style = getComputedStyle(element);
            if(style.position !== 'fixed' || style.display === 'none') return;
            if(faded.some(function(parent){ return parent.contains(element); })) return;
            faded.push(element);
            var fading = fades.filter(function(fade){ return fade.effect.target === element; })[0];
            if(fading){
                if(fading.playbackRate < 0) fading.reverse();
                return;
            }
            var fade = element.animate([{ opacity: 0 }], { duration: settings.overlay_transition * 1000, easing: 'ease', fill: 'forwards' });
            fade.onfinish = function(){
                if(fade.playbackRate > 0) return;
                fade.cancel();
                fades.splice(fades.indexOf(fade), 1);
            };
            fades.push(fade);
        });
    }

    function removeFades(){
        fades.forEach(function(fade){ fade.cancel(); });
        fades = [];
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Zoom spring
    //
    ////////////////////////////////////////////////////////////////////////

    function transformOf(state){
        return 'translate(' + state.x + 'px, ' + state.y + 'px) scale(' + state.scale + ')';
    }

    function render(){
        body.style.transformOrigin = '0 0';
        body.style.transition = 'none';
        body.style.transform = transformOf(spring.now);
    }

    // Critically damped spring
    function springAt(time){
        var rate = Math.sqrt(settings.stiffness);
        var decay = Math.exp(-rate * time);
        var state = { now: {}, speed: {} };
        for(var key in spring.now){
            var offset = spring.now[key] - spring.target[key];
            var pull = spring.speed[key] + rate * offset;
            state.now[key] = spring.target[key] + (offset + pull * time) * decay;
            state.speed[key] = (spring.speed[key] - rate * pull * time) * decay;
        }
        return state;
    }

    // Compare translation and scale in pixels
    function resting(state){
        var size = Math.max(page.offsetWidth, windowSize().height);
        for(var key in state.now){
            var pixels = key === 'scale' ? size : 1;
            if(Math.abs(state.now[key] - spring.target[key]) * pixels > 0.25 || Math.abs(state.speed[key]) * pixels > 5) return false;
        }
        return true;
    }

    // Sample the spring at 60 Hz to generate animation keyframes
    function fly(target){
        stopSpring();
        spring.target = copy(target);
        var path = [];
        var state = { now: spring.now, speed: spring.speed };
        if(settings.stiffness > 0){
            for(var time = 0; !resting(state) && time < 5; time += 1 / 60){
                state = springAt(time);
                path.push(state.now);
            }
        }
        if(path.length < 2) return land();
        path[path.length - 1] = copy(spring.target);
        var follow = flyTitles(path);
        body.style.transformOrigin = '0 0';
        body.style.transition = 'none';
        body.style.transform = transformOf(spring.target);
        var zoom = body.animate(path.map(function(point){ return { transform: transformOf(point) }; }), { duration: (path.length - 1) / 60 * 1000, easing: 'linear' });
        showFrameLater((path.length - 1) / 60 * 1000);
        spring.animations = [zoom].concat(follow);
        spring.started = zoom;
        zoom.onfinish = function(){
            if(spring.started === zoom) land();
        };
        // Start the page and title animations together after the first paint
        if(!wait_first_frame) return releaseOverlay();
        var together = spring.animations.slice();
        together.forEach(function(animation){ animation.pause(); });
        spring.frame = requestAnimationFrame(function(){
            spring.frame = requestAnimationFrame(function(){
                spring.frame = 0;
                if(spring.started !== zoom) return;
                together.forEach(function(animation){ animation.play(); });
                releaseOverlay();
            });
        });
    }

    function releaseOverlay(){
        if(overlay) overlay.classList.remove('held');
    }

    // When reversing a zoom, keep both the position and the velocity of the spring
    function sync(){
        if(!spring.animations.length) return;
        var state = springAt((spring.started.currentTime || 0) / 1000);
        spring.now = state.now;
        spring.speed = state.speed;
        stopSpring();
        render();
    }

    function stopSpring(){
        cancelAnimationFrame(spring.frame);
        spring.frame = 0;
        spring.animations.forEach(function(animation){ animation.cancel(); });
        spring.animations = [];
        spring.started = null;
    }

    function copy(state){
        var copied = {};
        for(var key in state) copied[key] = state[key];
        return copied;
    }

    function land(){
        stopSpring();
        spring.speed = { scale: 0, x: 0, y: 0 };
        spring.now = copy(spring.target);
        releaseOverlay();
        if(zoomedOut()){
            go('map');
            render();
            remap();
            if(!titlesFrame) showTitles();
            handToScroll();
        }else{
            go('page');
        }
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // State transitions. The zoom can reverse at any point
    //
    ////////////////////////////////////////////////////////////////////////

    function zoomedOut(){
        return state === 'opening' || state === 'map';
    }

    function go(next){
        var was = state;
        state = next;
        if(next === 'page') restorePage();
        html.classList.toggle('birdview_on', next !== 'page');
        updateButtons();
        if(was === 'page' && next !== 'page' && settings.callback_start) settings.callback_start();
        if(was !== 'page' && next === 'page' && settings.callback_end) settings.callback_end();
    }

    function restorePage(){
        endDrag();
        stopSpring();
        setLayout('page');
        body.style.transform = '';
        body.style.transition = '';
        body.style.transformOrigin = '';
        body.style.willChange = '';
        body.inert = false;
        hideOverlay();
        removeTitles();
        fadeFixedElements(false);
    }

    // Finish closing if the browser restores the page from its navigation cache
    function onPageShow(e){
        if(e.persisted && state === 'closing') land();
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Birdview methods
    //
    ////////////////////////////////////////////////////////////////////////

    birdview.toggle = function(){
        zoomedOut() ? exitBirdview() : enterBirdview();
    };

    birdview.pause = function(){
        paused = true;
        exitBirdview();
    };

    birdview.resume = function(){
        paused = false;
    };

    // Birdview has nothing to show when the whole page is already visible
    function pageFits(){
        var scroller = document.scrollingElement;
        return scroller.scrollHeight <= scroller.clientHeight;
    }

    function enterBirdview(){
        if(zoomedOut() || (state === 'page' && pageFits())) return;
        sync();
        var from_page = state === 'page';
        if(from_page) measurePage();
        origin.page = window.scrollY;
        go('opening');
        // Block clicks beneath the overlay before the first layout measurement.
        if(settings.overlay) body.inert = true;
        if(from_page) measureEnds();
        var middle = windowSize().height / 2;
        var point = bodyPointAt(middle);
        turned_on_at = performance.now();
        frame_visible = smallestWindowHeight();
        map = mapZoom();
        var height = setLayout('map', mapHeight());
        if(frameShown()) scrollAndHold(clampScroll(progressAt(origin.page) * (height - windowSize().height), height));
        else scrollAndHold(clampScroll(page.top + map.y + map.scale * point - middle, height));
        origin.map = window.scrollY;
        map_still = false;
        showOverlay();
        fadeFixedElements(true);
        fly(map);
        watch();
    }

    // A click sets the zoom center. The jump buttons specify a scroll position.
    function exitBirdview(screen_Y, scroll_Y){
        if(!zoomedOut()) return;
        endDrag();
        sync();
        var anchor = screen_Y === undefined ? windowSize().height / 2 : screen_Y;
        var point = bodyPointAt(anchor);
        if(screen_Y === undefined && scroll_Y === undefined && frameShown()) scroll_Y = pageScrollAt(frameGeometry().progress);
        go('closing');
        unwatch();
        fadeOverlay();
        var unmoved = screen_Y === undefined && Math.abs(window.scrollY - origin.map) < 1;
        var height = setLayout('map', pageHeight());
        if(scroll_Y !== undefined) scrollAndHold(clampScroll(scroll_Y, height));
        else scrollAndHold(unmoved ? origin.page : clampScroll(page.top + point - anchor, height));
        fly({ scale: 1, x: 0, y: 0 });
    }

    // Offset the page by the scroll distance to keep it still on screen
    function scrollAndHold(scroll_Y){
        var before = window.scrollY;
        window.scrollTo(window.scrollX, scroll_Y);
        spring.now.y += window.scrollY - before;
        render();
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Update while zoomed out
    //
    ////////////////////////////////////////////////////////////////////////

    var mapped_for = null;
    var mapped_height = 0;

    function sizes(){
        return [html.clientWidth, body.offsetHeight].join();
    }

    function watch(){
        mapped_for = sizes();
        mapped_height = window.innerHeight;
        watcher = new ResizeObserver(remap);
        watcher.observe(body);
        window.addEventListener('resize', remap, false);
        if(!scroll_timeline) window.addEventListener('scroll', placeFrame, { passive: true });
    }

    function unwatch(){
        if(watcher) watcher.disconnect();
        watcher = null;
        window.removeEventListener('resize', remap, false);
        window.removeEventListener('scroll', placeFrame, { passive: true });
    }

    function remap(){
        // Keep the page and labels on the same animation until the zoom lands.
        if(state !== 'map') return;
        var resized = sizes() !== mapped_for;
        if(!resized && window.innerHeight === mapped_height) return;
        mapped_height = window.innerHeight;
        frame_visible = smallestWindowHeight();
        // A change in viewport height alone may only affect the frame
        if(!resized && Math.abs(mapScale() - map.scale) < 0.0001) return placeFrame();
        mapped_for = sizes();
        var middle = windowSize().height / 2;
        var point = bodyPointAt(middle);
        // Keep the same point in the middle of the window as the page resizes
        if(html.clientWidth !== page.windowWidth){
            page.width = (parseFloat(page.width) + html.clientWidth - page.windowWidth) + 'px';
            page.offsetWidth += html.clientWidth - page.windowWidth;
            page.windowWidth = html.clientWidth;
            body.style.width = page.width;
        }
        spring.now = map = mapZoom();
        render();
        var height = mapHeight();
        html.style.height = Math.ceil(height) + 'px';
        window.scrollTo(window.scrollX, clampScroll(page.top + map.y + map.scale * point - middle, height));
        placeEdges();
        scheduleTitles();
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Events
    //
    ////////////////////////////////////////////////////////////////////////

    function onOverlayControl(target){
        return !!(overlay && overlay.contains(target) && target.closest('a, button'));
    }

    function eventHandler(e){
        if(paused) return;
        if(e.type === 'keydown'){
            var modifiers = e.ctrlKey || e.shiftKey || e.altKey || e.metaKey;
            var typing = e.target.closest && e.target.closest('input:not([type=button]), textarea, select, [contenteditable]');
            if(e.keyCode == settings.shortcut && !modifiers && !e.repeat && !typing){
                learn();
                birdview.toggle();
            }else if(e.key === 'Escape' && zoomedOut()){
                exitBirdview();
            }
        }

        if(e.type === 'click' && e.timeStamp < turned_on_at) return;

        if(e.type === 'click'){
            var zone = e.target.closest && e.target.closest('[data-birdview-edge]');
            if(e.target.closest('.birdview_toggle')){
                birdview.toggle();
            }else if(e.target.closest('#birdview_auto_generated_top_button') && state === 'page'){
                scrollToTop();
            }else if(zone && zoomedOut()){
                jumpTo(zone.getAttribute('data-birdview-edge'));
            }else if(zoomedOut() && !onOverlayControl(e.target)){
                exitBirdview(e.clientY);
            }
        }

        if(e.type === 'touchstart'){
            touch.moved = false;
            touch.began = e.timeStamp;
            // Inspired by reveal.js https://github.com/hakimel/reveal.js
            touch.startX = e.touches[0].clientX;
            touch.startY = e.touches[0].clientY;
            touch.count = e.touches.length;
            touch.pinch = null;
            touch.zoomed = !atNativeScale();
            if(e.touches.length === 2){
                touch.startSpan = distanceBetween({
                    x: e.touches[1].clientX,
                    y: e.touches[1].clientY
                },{
                    x: touch.startX,
                    y: touch.startY
                });
            }
        }

        // Tap to dive
        if(e.type === 'touchend' && zoomedOut() && touch.began >= turned_on_at && !touch.moved && touch.count === 1 && e.changedTouches.length === 1){
            if(!onOverlayControl(e.target) && !e.target.closest('.birdview_toggle, [data-birdview-edge]')){
                e.preventDefault();
                exitBirdview(touch.startY);
            }
        }

        if(e.type === 'touchmove'){
            touch.moved = true;
            if(touch.zoomed || !atNativeScale()) return;

            // Lock the pinch direction after 1px of movement and trigger the zoom after 30px
            if(e.touches.length === 2 && touch.count === 2){
                var currentSpan = distanceBetween({
                    x: e.touches[1].clientX,
                    y: e.touches[1].clientY
                },{
                    x: e.touches[0].clientX,
                    y: e.touches[0].clientY
                });
                var change = currentSpan - touch.startSpan;
                if(!touch.pinch && Math.abs(change) > 1) touch.pinch = change < 0 ? 'in' : 'out';
                if(touch.pinch === 'in'){
                    e.preventDefault();
                    if(change < -30 && !zoomedOut()){
                        learn();
                        enterBirdview();
                    }
                }else if(touch.pinch === 'out' && zoomedOut()){
                    e.preventDefault();
                    if(change > 30) exitBirdview((e.touches[0].clientY + e.touches[1].clientY) * 0.5);
                }
            }
        }
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Initialize
    //
    ////////////////////////////////////////////////////////////////////////

    function extend(defaults, options){
        var extended = {};
        var prop;
        for(prop in defaults){
            if(Object.prototype.hasOwnProperty.call(defaults, prop)) extended[prop] = defaults[prop];
        }
        for(prop in options){
            if(Object.prototype.hasOwnProperty.call(options, prop)) extended[prop] = options[prop];
        }
        return extended;
    }

    birdview.init = function(options){
        if(!supports) return console.log('Birdview is not supported on this browser');
        birdview.destroy();
        settings = extend(defaults, options || {});
        if(settings.button) createButtons();

        if(settings.touch){
            document.addEventListener('touchstart', eventHandler, false);
            document.addEventListener('touchmove', eventHandler, {passive: false, capture: false});
            document.addEventListener('touchend', eventHandler, {passive: false, capture: false});
        }

        document.addEventListener('keydown', eventHandler, false);
        document.addEventListener('click', eventHandler, false);
        window.addEventListener('pageshow', onPageShow, false);
    };

    ////////////////////////////////////////////////////////////////////////
    //
    // Destroy
    //
    ////////////////////////////////////////////////////////////////////////

    birdview.destroy = function(){
        if(!settings) return;
        unwatch();
        go('page');
        paused = false;
        removeFades();
        removeInterface();

        if(settings.touch){
            document.removeEventListener('touchstart', eventHandler, false);
            document.removeEventListener('touchmove', eventHandler, {passive: false, capture: false});
            document.removeEventListener('touchend', eventHandler, {passive: false, capture: false});
        }

        document.removeEventListener('keydown', eventHandler, false);
        document.removeEventListener('click', eventHandler, false);
        window.removeEventListener('pageshow', onPageShow, false);

        settings = null;
    };

    return birdview;
});
