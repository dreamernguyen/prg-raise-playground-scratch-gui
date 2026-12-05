import PropTypes from 'prop-types';
import React from 'react';

import Box from '../box/box.jsx';
import Selector from './selector.jsx';
import styles from './asset-panel.css';

const AssetPanel = ({ readOnly, ...props }) => (
    <Box className={styles.wrapper}>
        <Selector
            className={styles.selector}
            {...props}
        />
        <Box
            className={styles.detailArea}
            style={readOnly ? { pointerEvents: 'none', userSelect: 'none' } : undefined}
        >
            {props.children}
        </Box>
    </Box>
);

AssetPanel.propTypes = {
    ...Selector.propTypes,
    readOnly: PropTypes.bool
};

export default AssetPanel;
